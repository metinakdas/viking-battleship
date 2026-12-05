import { memo, useCallback, useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { GestureDetector, type GestureType } from 'react-native-gesture-handler';

import { BOARD_SIZE, COLUMN_LABELS, type Coord } from '@/game';

import type { GridConfig } from './canvas/pixelGrid';
import { Frame, Txt } from './kit';
import { PixelGrid } from './PixelGrid';
import { A, themed } from './theme';

export type GridBoardProps = {
  /** Izgaranın sol üst köşesi ve boyutu (tasarım tuvali px). */
  left: number;
  top: number;
  size: number;
  config: GridConfig;
  /** Çift çerçeve rengi (kendi: camgöbeği, düşman: kırmızı, kapak: beyaz). */
  frameColor: string;
  /** Harf satırının üstü ve rakam sütununun sol kenarı (yoksa etiket çizilmez). */
  labels?: { lettersTop: number; numbersLeft: number };
  /** Sarıya dönen harf/rakam (nişan). */
  highlight?: Coord | null;
  /** Etkileşim: tanımlıysa her hücre erişilebilir bir düğmedir. */
  onCellPress?: (c: Coord) => void;
  onCellHover?: (c: Coord | null) => void;
  onCellLongPress?: (c: Coord) => void;
  /** Web sağ tık (yerleştirmede döndür). */
  onCellContextMenu?: (c: Coord) => void;
  cellLabel?: (c: Coord) => string;
  disabled?: boolean;
  /** Sürükle-bırak hareketi (yerleştirme). */
  gesture?: GestureType;
  /** Izgara üstünde mutlak konumlu ek katman (ör. "E5 ATEŞ!" etiketi). */
  children?: ReactNode;
  boardRef?: (v: View | null) => void;
  accessibilityLabel?: string;
};

/** Tasarımdaki ızgara bloğu: çift çerçeve + canlı piksel ızgara + A–J / 1–10 + etkileşim. */
export function GridBoard({
  left,
  top,
  size,
  config,
  frameColor,
  labels,
  highlight,
  gesture,
  ...rest
}: GridBoardProps) {
  const cell = size / BOARD_SIZE;
  const overlay = (
    <GridOverlay
      {...rest}
      style={[styles.abs, { left, top, width: size, height: size }]}
      cell={cell}
    />
  );

  return (
    <>
      <Frame
        color={frameColor}
        style={[styles.abs, { left: left - 6, top: top - 6, width: size + 12, height: size + 12 }]}
      />
      <View style={[styles.abs, { left, top, width: size, height: size }]} pointerEvents="none">
        <PixelGrid {...config} size={size} />
      </View>
      {labels ? (
        <BoardLabels
          left={left}
          top={top}
          size={size}
          lettersTop={labels.lettersTop}
          numbersLeft={labels.numbersLeft}
          col={highlight?.col ?? -1}
          row={highlight?.row ?? -1}
        />
      ) : null}
      {gesture ? <GestureDetector gesture={gesture}>{overlay}</GestureDetector> : overlay}
    </>
  );
}

/**
 * Harf ve rakam etiketleri (tasarım tuvali). memo: yalnızca nişanın satırı/sütunu değişince
 * yeniden çizilir; atışta, sayaçta ya da yerleştirmede değişmez.
 */
const BoardLabels = memo(function BoardLabels({
  left,
  top,
  size,
  lettersTop,
  numbersLeft,
  col,
  row,
}: {
  left: number;
  top: number;
  size: number;
  lettersTop: number;
  numbersLeft: number;
  col: number;
  row: number;
}) {
  const cell = size / BOARD_SIZE;
  return (
    <>
      <View style={[styles.abs, styles.row, { left, top: lettersTop, width: size }]}>
        {COLUMN_LABELS.map((l, i) => (
          <Txt
            key={l}
            font="press"
            size={24}
            align="center"
            color={col === i ? A.yellow : A.muted}
            style={{ width: cell }}
            aria-hidden
          >
            {l}
          </Txt>
        ))}
      </View>
      <View style={[styles.abs, { left: numbersLeft, top, width: 52 }]}>
        {Array.from({ length: BOARD_SIZE }, (_, i) => (
          <Txt
            key={i}
            font="press"
            size={24}
            align="right"
            color={row === i ? A.yellow : A.muted}
            style={{ height: cell, lineHeight: cell }}
            aria-hidden
          >
            {i + 1}
          </Txt>
        ))}
      </View>
    </>
  );
});

type OverlayProps = Pick<
  GridBoardProps,
  | 'onCellPress'
  | 'onCellHover'
  | 'onCellLongPress'
  | 'onCellContextMenu'
  | 'cellLabel'
  | 'disabled'
  | 'children'
  | 'boardRef'
  | 'accessibilityLabel'
> & { cell: number; style: StyleProp<ViewStyle> };

/** Izgaranın dokunma katmanı: her hücre erişilebilir bir düğme; web'de sağ tık hücreye gider. */
function GridOverlay({
  cell,
  style,
  onCellPress,
  onCellHover,
  onCellLongPress,
  onCellContextMenu,
  cellLabel,
  disabled,
  children,
  boardRef,
  accessibilityLabel,
}: OverlayProps) {
  const interactive = Boolean(onCellPress || onCellHover || onCellLongPress);
  const overlayRef = useRef<View | null>(null);
  // En güncel geri çağrılar ref'te; hücrelere sabit işlevler gider. Böylece memo'lu 100 hücre
  // her render'da (atış, nişan, sayaç) yeniden çizilmez: yalnızca etiketi/durumu değişen hücre.
  // Yerleşim efekti commit içinde çalışır: hiçbir dokunuş eski geri çağrıyı görmez.
  const handlers = useRef({ onCellPress, onCellHover, onCellLongPress });
  useLayoutEffect(() => {
    handlers.current = { onCellPress, onCellHover, onCellLongPress };
  });
  const press = useCallback((c: Coord) => handlers.current.onCellPress?.(c), []);
  const hover = useCallback((c: Coord | null) => handlers.current.onCellHover?.(c), []);
  const longPress = useCallback((c: Coord) => handlers.current.onCellLongPress?.(c), []);

  // Web: sağ tık → hücre (sayfa menüsü açılmaz).
  useEffect(() => {
    if (Platform.OS !== 'web' || !onCellContextMenu) return;
    const el = overlayRef.current as unknown as HTMLElement | null;
    if (!el?.addEventListener) return;
    const handler = (e: MouseEvent) => {
      const r = el.getBoundingClientRect();
      const col = Math.floor(((e.clientX - r.left) / r.width) * BOARD_SIZE);
      const row = Math.floor(((e.clientY - r.top) / r.height) * BOARD_SIZE);
      if (col < 0 || row < 0 || col >= BOARD_SIZE || row >= BOARD_SIZE) return;
      e.preventDefault();
      onCellContextMenu({ row, col });
    };
    el.addEventListener('contextmenu', handler);
    return () => el.removeEventListener('contextmenu', handler);
  }, [onCellContextMenu]);

  return (
    <View
      ref={(v) => {
        overlayRef.current = v;
        boardRef?.(v);
      }}
      style={style}
      accessibilityLabel={accessibilityLabel}
      {...({ dataSet: { grid: '1' } } as object)}
    >
      {interactive
        ? Array.from({ length: BOARD_SIZE }, (_, row) => (
            <View key={row} style={styles.row}>
              {Array.from({ length: BOARD_SIZE }, (_, col) => (
                <GridCellButton
                  key={col}
                  row={row}
                  col={col}
                  size={cell}
                  disabled={Boolean(disabled)}
                  label={cellLabel?.({ row, col }) ?? `${COLUMN_LABELS[col]}${row + 1}`}
                  onPress={press}
                  onHover={hover}
                  onLongPress={onCellLongPress ? longPress : undefined}
                />
              ))}
            </View>
          ))
        : null}
      {children}
    </View>
  );
}

/** Tek hücre düğmesi. memo: yalnızca kendi etiketi, boyutu ya da etkinliği değişince çizilir. */
const GridCellButton = memo(function GridCellButton({
  row,
  col,
  size,
  disabled,
  label,
  onPress,
  onHover,
  onLongPress,
}: {
  row: number;
  col: number;
  size: number;
  disabled: boolean;
  label: string;
  onPress: (c: Coord) => void;
  onHover: (c: Coord | null) => void;
  onLongPress?: (c: Coord) => void;
}) {
  return (
    <Pressable
      style={{ width: size, height: size }}
      disabled={disabled}
      accessibilityRole="button"
      aria-disabled={disabled}
      accessibilityLabel={label}
      onPress={() => onPress({ row, col })}
      onLongPress={onLongPress ? () => onLongPress({ row, col }) : undefined}
      delayLongPress={450}
      onHoverIn={() => onHover({ row, col })}
      onHoverOut={() => onHover(null)}
    />
  );
});

/**
 * Akış (flex) yerleşiminde ızgara: harf/rakam payıyla birlikte boyutlu bir kutu. Dikey (mobil)
 * ekranlarda mutlak koordinat hesaplamadan kullanılır.
 */
export function GridInFlow({
  size,
  labels = true,
  style,
  ...rest
}: Omit<GridBoardProps, 'left' | 'top' | 'labels'> & {
  labels?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const gl = labels ? 64 : 8;
  const gt = labels ? 46 : 8;
  return (
    <View style={[{ width: size + gl + 8, height: size + gt + 8 }, style]}>
      <GridBoard
        {...rest}
        size={size}
        left={gl}
        top={gt}
        labels={labels ? { lettersTop: gt - 40, numbersLeft: gl - 62 } : undefined}
      />
    </View>
  );
}

/* ───────────── Telefon ───────────── */

/** Telefon ızgarasında harf satırı yüksekliği ve rakam sütunu genişliği (css px). */
const P_LABEL_H = 16;
const P_LABEL_W = 20;
/** Çerçeve (3) + dış halka (3), iki yanda. */
const P_FRAME = 12;

/**
 * Verilen genişliğe sığan en büyük hücre (tam sayı css px). Telefonda tahta ekran genişliğini
 * doldurur; tuval ölçeği yoktur.
 */
export function phoneCell(width: number, labels = true): number {
  return Math.max(8, Math.floor((width - P_FRAME - 4 - (labels ? P_LABEL_W : 0)) / BOARD_SIZE));
}

/** Telefon ızgarasının kapladığı yükseklik (harf satırı + çerçeve + gölge dahil). */
export function phoneGridHeight(cell: number, labels = true): number {
  return cell * BOARD_SIZE + P_FRAME + 4 + (labels ? P_LABEL_H : 0);
}

/**
 * Telefon ızgarası: akış yerleşiminde, gerçek css pikseliyle. İnce (3 px) çift çerçeve, 8 px
 * harf/rakamlar. Koordinatlar her dilde soldan sağa (A–J): sağdan sola dillerde aynalanmaz.
 */
export function PhoneGrid({
  cell,
  labels = true,
  config,
  frameColor,
  highlight,
  gesture,
  style,
  ...rest
}: Omit<GridBoardProps, 'left' | 'top' | 'size' | 'labels'> & {
  cell: number;
  labels?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const size = cell * BOARD_SIZE;
  const overlay = (
    <GridOverlay
      {...rest}
      style={[styles.abs, { left: 0, top: 0, width: size, height: size }]}
      cell={cell}
    />
  );
  return (
    <View style={[styles.pRoot, nativeLtr, style]} {...webLtr}>
      {labels ? <PhoneLetters cell={cell} col={highlight?.col ?? -1} /> : null}
      <View style={styles.row}>
        {labels ? <PhoneNumbers cell={cell} row={highlight?.row ?? -1} /> : null}
        <View style={[styles.pFrame, { borderColor: frameColor }]}>
          <View style={{ width: size, height: size }}>
            <View style={StyleSheet.absoluteFill} pointerEvents="none">
              <PixelGrid {...config} size={size} />
            </View>
            {gesture ? <GestureDetector gesture={gesture}>{overlay}</GestureDetector> : overlay}
          </View>
        </View>
      </View>
    </View>
  );
}

/** Telefon harf satırı (A–J). memo: yalnızca nişan sütunu değişince çizilir. */
const PhoneLetters = memo(function PhoneLetters({ cell, col }: { cell: number; col: number }) {
  return (
    <View style={[styles.row, { marginLeft: P_LABEL_W + 6, height: P_LABEL_H }]}>
      {COLUMN_LABELS.map((l, i) => (
        <Txt
          key={l}
          font="press"
          size={8}
          lh={1}
          align="center"
          color={col === i ? A.yellow : A.muted}
          style={{ width: cell }}
          aria-hidden
        >
          {l}
        </Txt>
      ))}
    </View>
  );
});

/** Telefon rakam sütunu (1–10). memo: yalnızca nişan satırı değişince çizilir. */
const PhoneNumbers = memo(function PhoneNumbers({ cell, row }: { cell: number; row: number }) {
  return (
    <View style={{ width: P_LABEL_W, paddingTop: 6 }}>
      {Array.from({ length: BOARD_SIZE }, (_, i) => (
        <Txt
          key={i}
          font="press"
          size={8}
          align="right"
          color={row === i ? A.yellow : A.muted}
          style={{ height: cell, lineHeight: cell, paddingRight: 4 }}
          aria-hidden
        >
          {i + 1}
        </Txt>
      ))}
    </View>
  );
});

/** Izgara her dilde soldan sağa (web: dir özniteliği, native: Yoga direction). */
const webLtr: object = Platform.OS === 'web' ? { dir: 'ltr' } : {};
const nativeLtr: ViewStyle | null = Platform.OS === 'web' ? null : { direction: 'ltr' };

const styles = themed(() =>
  StyleSheet.create({
    abs: { position: 'absolute' },
    row: { flexDirection: 'row' },
    pRoot: { alignSelf: 'center' },
    pFrame: {
      margin: 3,
      borderWidth: 3,
      boxShadow: `0px 0px 0px 3px ${A.frameOuter}, 4px 4px 0px 3px ${A.bgDeep}`,
    },
  }),
);
