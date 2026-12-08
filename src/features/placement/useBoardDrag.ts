/* eslint-disable react-hooks/refs, react-hooks/purity --
 * react-native-gesture-handler 2.x'in builder API'si (Gesture.Pan().onStart(fn)) geri çağrıları
 * render sırasında alır ama YALNIZCA dokunma olaylarında (runOnJS) çağırır. React Compiler bunu
 * göremediği için içlerindeki ref okumalarını "render sırasında" sayıyor. Hareketler arası hızlı
 * olaylarda güncel değer gerektiğinden ref şart; istisna yalnızca bu dosyayla sınırlı.
 */
import { useLayoutEffect, useMemo, useRef, useState, type Dispatch } from 'react';
import { Animated, type View } from 'react-native';
import { Gesture, PointerType } from 'react-native-gesture-handler';

import {
  BOARD_SIZE,
  sameCoord,
  shipSize,
  type Coord,
  type Orientation,
  type ShipType,
} from '@/game';

import {
  centerOffset,
  grabOffset,
  originFromGrab,
  shipAt,
  type PlacementAction,
  type PlacementState,
} from './model';

export type DragState = {
  readonly ship: ShipType;
  /** Geminin tutulduğu hücre (baştan itibaren). */
  readonly offset: number;
  readonly orientation: Orientation;
  /** İmlecin altındaki tahta hücresi; tahta dışındaysa null. */
  readonly cell: Coord | null;
  readonly source: 'board' | 'list';
};

type Options = {
  state: PlacementState;
  dispatch: Dispatch<PlacementAction>;
  cellSize: number;
  /** Board kökünden ızgaranın başlangıcına uzaklık (etiket + kenarlık). */
  gridOffset: number;
  /**
   * Telefon: parmakla sürüklenen gemi parmağın altında kalmasın; gemi ve hedef hücre parmağın
   * üstüne kaldırılır. Fare ile sürüklemede etkisiz.
   */
  touchLift?: boolean;
};

/** Tıklamanın sürüklemeye dönmemesi için eşik (px): fare/parmak titremesi bunu geçmez. */
const DRAG_THRESHOLD = 8;
/** Kayan sayfada listeden sürüklemeyi başlatan basılı tutma süresi. */
const LIST_HOLD_MS = 180;

/**
 * Sürükle-bırak: tahtadaki gemiyi taşı ya da listeden tahtaya çek. Bırakılan yer önizlemede
 * gösterilen yerdir (sığdırma/kaydırma dahil). Geçersiz yere ya da tahta dışına bırakılan gemi
 * geldiği yere döner. Sürükleme seçimi değiştirmez: bırakılan gemi sabitlenir.
 */
export function useBoardDrag({
  state,
  dispatch,
  cellSize,
  gridOffset,
  touchLift = false,
}: Options) {
  const [drag, setDragState] = useState<DragState | null>(null);
  const [ghost] = useState(() => new Animated.ValueXY());

  const rootRef = useRef<View>(null);
  const boardRef = useRef<View>(null);
  /** Olay geri çağrılarının okuduğu güncel değerler. */
  const live = useRef({
    state,
    cellSize,
    gridOffset,
    touchLift,
    /** Bu sürüklemede parmağın üstüne kaldırma (px); fare ile 0. */
    lift: 0,
    drag: null as DragState | null,
    rootOrigin: { x: 0, y: 0 },
    gridOrigin: { x: 0, y: 0 },
    suppressPressUntil: 0,
    /** İlk dokunulan nokta (tahta koordinatı). */
    pressPoint: { x: 0, y: 0 },
  });

  useLayoutEffect(() => {
    live.current.state = state;
    live.current.cellSize = cellSize;
    live.current.gridOffset = gridOffset;
    live.current.touchLift = touchLift;
  }, [state, cellSize, gridOffset, touchLift]);

  const api = useMemo(() => {
    const l = live.current;

    const setDrag = (d: DragState | null) => {
      l.drag = d;
      setDragState(d);
    };

    const measure = () => {
      rootRef.current?.measureInWindow((x, y) => (l.rootOrigin = { x, y }));
      boardRef.current?.measureInWindow(
        (x, y) => (l.gridOrigin = { x: x + l.gridOffset, y: y + l.gridOffset }),
      );
    };

    const updateCell = (c: Coord | null) => {
      const d = l.drag;
      if (!d) return;
      const same = c === d.cell || (c !== null && d.cell !== null && sameCoord(c, d.cell));
      if (!same) setDrag({ ...d, cell: c });
    };

    const finish = () => {
      const d = l.drag;
      if (!d) return;
      // Tahta dışı: hiçbir şey değişmez (tahtadaki gemi yerinde, listedeki listede kalır).
      if (!d.cell) return;
      dispatch({
        type: 'drop',
        ship: d.ship,
        origin: originFromGrab(d.cell, d.offset, d.orientation),
      });
    };

    // onFinalize, sürükleme hiç başlamasa da (basıp bırakma = tıklama) çağrılır;
    // yalnızca gerçek bir sürüklemeden sonra gelen tıklamayı yut.
    const end = () => {
      if (!l.drag) return;
      setDrag(null);
      l.suppressPressUntil = Date.now() + 250;
    };

    const moveGhost = (ax: number, ay: number, d: Pick<DragState, 'offset' | 'orientation'>) => {
      const s = l.cellSize;
      const along = d.offset * s + s / 2;
      ghost.setValue({
        x: ax - l.rootOrigin.x - (d.orientation === 'horizontal' ? along : s / 2),
        y: ay - l.lift - l.rootOrigin.y - (d.orientation === 'vertical' ? along : s / 2),
      });
    };

    /**
     * Parmakla sürüklemede kaldırma: geminin tutulan hücreden aşağıda kalan kısmı + 2 hücre.
     * Böylece geminin tamamı ve önizleme parmağın üstünde görünür.
     */
    const liftFor = (
      pointer: PointerType,
      d: Pick<DragState, 'ship' | 'offset' | 'orientation'>,
    ) => {
      if (!l.touchLift || pointer !== PointerType.TOUCH) return 0;
      const below = d.orientation === 'vertical' ? shipSize(d.ship) - 1 - d.offset : 0;
      return (below + 2) * l.cellSize;
    };

    const local = (x: number, y: number) =>
      cellFromPoint(x - l.gridOffset, y - l.gridOffset, l.cellSize);

    const boardPan = Gesture.Pan()
      .runOnJS(true)
      .minDistance(DRAG_THRESHOLD)
      // onStart, hareketin ETKİNLEŞTİĞİ andaki konumu verir (minDistance kadar kaymış; web'de
      // translation da 0 gelir). Hangi gemiyi tuttuğumuzu ilk dokunulan noktadan bul.
      .onBegin((e) => {
        l.pressPoint = { x: e.x, y: e.y };
      })
      .onStart((e) => {
        const c = local(l.pressPoint.x, l.pressPoint.y);
        const p = c ? shipAt(l.state.fleet, c) : null;
        if (!c || !p) return;
        measure();
        const d: DragState = {
          ship: p.ship,
          offset: grabOffset(p, c),
          orientation: p.orientation,
          cell: c,
          source: 'board',
        };
        l.lift = liftFor(e.pointerType, d);
        setDrag(d);
      })
      .onUpdate((e) => {
        if (l.drag) updateCell(local(e.x, e.y - l.lift));
      })
      .onEnd(finish)
      .onFinalize(end);

    const listPans = new Map<string, ReturnType<typeof Gesture.Pan>>();
    /**
     * Listeden sürükleme. `hold`: sayfa kayarken (kısa telefon ekranı) kartın üstünde parmağı
     * kaydırmak sayfayı kaydırsın, gemi yerleştirmesin; sürükleme kısa basılı tutunca başlar.
     */
    const listPan = (ship: ShipType, hold = false) => {
      const key = `${ship}:${hold}`;
      const cached = listPans.get(key);
      if (cached) return cached;
      const base = Gesture.Pan().runOnJS(true);
      const g = (
        hold ? base.activateAfterLongPress(LIST_HOLD_MS) : base.minDistance(DRAG_THRESHOLD)
      )
        .onStart((e) => {
          measure();
          const st = l.state;
          const orientation = st.fleet.find((p) => p.ship === ship)?.orientation ?? st.orientation;
          const d: DragState = {
            ship,
            offset: centerOffset(ship),
            orientation,
            cell: null,
            source: 'list',
          };
          l.lift = liftFor(e.pointerType, d);
          setDrag(d);
          moveGhost(e.absoluteX, e.absoluteY, d);
        })
        .onUpdate((e) => {
          const d = l.drag;
          if (!d) return;
          moveGhost(e.absoluteX, e.absoluteY, d);
          updateCell(
            cellFromPoint(
              e.absoluteX - l.gridOrigin.x,
              e.absoluteY - l.lift - l.gridOrigin.y,
              l.cellSize,
            ),
          );
        })
        .onEnd(finish)
        .onFinalize(end);
      listPans.set(key, g);
      return g;
    };

    return {
      boardPan,
      listPan,
      measure,
      /** Hücre tıklaması sürüklemenin parçası/artığı mı? (olay işleyicide çağrılır) */
      shouldSuppressPress: () => l.drag !== null || Date.now() < l.suppressPressUntil,
    };
  }, [dispatch, ghost]);

  return { drag, ghost, rootRef, boardRef, ...api };
}

/** Izgaranın sol üstüne göre bir noktanın hücresi (dışındaysa null). */
export function cellFromPoint(x: number, y: number, cellSize: number): Coord | null {
  const col = Math.floor(x / cellSize);
  const row = Math.floor(y / cellSize);
  if (row < 0 || col < 0 || row >= BOARD_SIZE || col >= BOARD_SIZE) return null;
  return { row, col };
}
