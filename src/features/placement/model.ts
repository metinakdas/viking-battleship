/**
 * Yerleştirme ekranının saf durumu. Kurallar src/game/placement'ta; burada yalnızca ekranın
 * kendi durumu var: seçili gemi, elde tutulan geminin yönü, sıradaki gemiyi otomatik seçme ve
 * bağışlayıcı yerleştirme (taşan gemiyi tahtaya sığdırma, çakışırsa en yakın boş yere kaydırma).
 * React import'u yok: Vitest ile test edilir.
 *
 * Etkileşim modeli (fare ve dokunma aynı):
 * - Seçili gemi her zaman HENÜZ YERLEŞMEMİŞ bir gemidir (ya da hiçbiri). Yerleşen gemi sabittir:
 *   imleci izleyen bir önizleme kalmaz, bir sonraki dokunuş onu yerinden oynatmaz.
 * - Boş kareye dokun → seçili gemi oraya (dokunulan kare geminin ortası) yerleşir; sıradaki gemi
 *   otomatik seçilir. Böylece filo art arda hızlı dokunuşlarla dizilir.
 * - Yerleşmiş gemiye dokun → gemi yerinde döner. Taşımak için sürükle.
 * - Filo listesinde yerleşmiş gemiye dokun → gemi tahtadan alınır ve seçilir (yeniden diz).
 */
import {
  BOARD_SIZE,
  checkShipPlacement,
  FLEET,
  inBounds,
  randomFleet,
  removeShip,
  sameCoord,
  shipCells,
  shipSize,
  type Coord,
  type Fleet,
  type Orientation,
  type Placement,
  type PlacementProblem,
  type ShipType,
} from '@/game';

export type PlacementState = {
  readonly fleet: Fleet;
  /** Seçili (henüz yerleşmemiş) gemi: dokunuş bunu yerleştirir, R bunu döndürür. */
  readonly selected: ShipType | null;
  /** Henüz yerleşmemiş seçili geminin yönü. Yerleşmiş gemiler kendi yönünü taşır. */
  readonly orientation: Orientation;
  /** Son başarısız denemenin sebebi (kullanıcıya ipucu). */
  readonly problem: PlacementProblem | null;
};

export const initialPlacement: PlacementState = {
  fleet: [],
  selected: FLEET[0]?.ship ?? null,
  orientation: 'horizontal',
  problem: null,
};

export type PlacementAction =
  /** Filo listesinden seç; yerleşmiş gemi tahtadan alınıp seçilir. null: seçimi bırak. */
  | { readonly type: 'select'; readonly ship: ShipType | null }
  /** Dokunuş: seçili (yoksa sıradaki) gemiyi, ortası bu karede olacak şekilde yerleştir. */
  | { readonly type: 'place'; readonly cell: Coord }
  /** Sürükle-bırak: gemiyi origin'e koy (yerleşmemişse ekle, yerleşmişse taşı). */
  | { readonly type: 'drop'; readonly ship: ShipType; readonly origin: Coord }
  /** Verilen gemi yerleşmişse yerinde döner; değilse seçili geminin yönü değişir. */
  | { readonly type: 'rotate'; readonly ship?: ShipType }
  /** Gemiyi tahtadan al ve seç. */
  | { readonly type: 'remove'; readonly ship: ShipType }
  | { readonly type: 'random'; readonly seed: number | string }
  | { readonly type: 'clear' };

export function placementReducer(state: PlacementState, action: PlacementAction): PlacementState {
  switch (action.type) {
    case 'select': {
      const ship = action.ship;
      if (ship && isPlaced(state.fleet, ship)) {
        return { ...state, fleet: removeShip(state.fleet, ship), selected: ship, problem: null };
      }
      return { ...state, selected: ship, problem: null };
    }

    case 'place': {
      const ship = state.selected ?? nextUnplaced(state.fleet);
      if (!ship) return state.problem ? { ...state, problem: null } : state;
      const origin = originFromGrab(action.cell, centerOffset(ship), state.orientation);
      return commit(state, { ship, origin, orientation: state.orientation });
    }

    case 'drop':
      return commit(state, candidateFor(state, action.ship, action.origin));

    case 'rotate': {
      const placed = action.ship ? state.fleet.find((p) => p.ship === action.ship) : undefined;
      if (placed) {
        return commit(state, { ...placed, orientation: flip(placed.orientation) });
      }
      const ship = action.ship ?? state.selected;
      if (!ship) return state;
      return { ...state, selected: ship, orientation: flip(state.orientation), problem: null };
    }

    case 'remove':
      return {
        ...state,
        fleet: removeShip(state.fleet, action.ship),
        selected: action.ship,
        problem: null,
      };

    case 'random':
      return { ...state, fleet: randomFleet(action.seed), selected: null, problem: null };

    case 'clear':
      return { ...initialPlacement, orientation: state.orientation };
  }
}

/**
 * Adayı bağışlayıcı biçimde uygula. Başarılıysa gemi sabitlenir ve seçim sıradaki yerleşmemiş
 * gemiye geçer (başka bir gemi seçiliyse o kalır). Başarısızsa filo değişmez, sebep kaydedilir;
 * yerleşmemiş gemi seçili kalır ki bir sonraki dokunuş onu yerleştirsin.
 */
function commit(state: PlacementState, candidate: Placement): PlacementState {
  const resolved = resolvePlacement(state.fleet, candidate);
  if (!resolved) {
    const problem = checkShipPlacement(state.fleet, clampPlacement(candidate)) ?? 'out_of_bounds';
    const selected = isPlaced(state.fleet, candidate.ship) ? state.selected : candidate.ship;
    return { ...state, selected, problem };
  }
  const fleet: Fleet = [...state.fleet.filter((p) => p.ship !== resolved.ship), resolved];
  const keep = state.selected && !isPlaced(fleet, state.selected) ? state.selected : null;
  return { ...state, fleet, selected: keep ?? nextUnplaced(fleet), problem: null };
}

function flip(o: Orientation): Orientation {
  return o === 'horizontal' ? 'vertical' : 'horizontal';
}

export function isPlaced(fleet: Fleet, ship: ShipType): boolean {
  return fleet.some((p) => p.ship === ship);
}

export function unplacedShips(fleet: Fleet): ShipType[] {
  return FLEET.map((f) => f.ship).filter((s) => !isPlaced(fleet, s));
}

export function nextUnplaced(fleet: Fleet): ShipType | null {
  return unplacedShips(fleet)[0] ?? null;
}

export function isComplete(fleet: Fleet): boolean {
  return unplacedShips(fleet).length === 0;
}

/** Dokunuşta/listeden sürüklemede geminin tutulduğu hücre: ortası (çift boyda baştan yarısı). */
export function centerOffset(ship: ShipType): number {
  return Math.floor((shipSize(ship) - 1) / 2);
}

/** Bırakılırsa oluşacak konum: yerleşmiş gemi kendi yönünü, yenisi ekranın yönünü kullanır. */
export function candidateFor(state: PlacementState, ship: ShipType, origin: Coord): Placement {
  const existing = state.fleet.find((p) => p.ship === ship);
  return { ship, origin, orientation: existing?.orientation ?? state.orientation };
}

/** Tahtadan taşan gemiyi içeri it (yön ve boy aynı kalır). */
export function clampPlacement(p: Placement): Placement {
  const size = shipSize(p.ship);
  const maxRow = BOARD_SIZE - (p.orientation === 'vertical' ? size : 1);
  const maxCol = BOARD_SIZE - (p.orientation === 'horizontal' ? size : 1);
  const clamp = (v: number, max: number) => Math.max(0, Math.min(max, v));
  return { ...p, origin: { row: clamp(p.origin.row, maxRow), col: clamp(p.origin.col, maxCol) } };
}

/** Çakışmada aranacak en uzak kaydırma (hücre). Daha uzağa atlamak şaşırtıcı olur. */
export const SNAP_RADIUS = 2;

/**
 * Bağışlayıcı yerleştirme: önce tahtaya sığdır, geçersizse SNAP_RADIUS içinde en yakın geçerli
 * konumu bul (aynı yön). Hiçbiri yoksa null. Kurallar (çakışma, temas) aynen geçerli.
 */
export function resolvePlacement(fleet: Fleet, candidate: Placement): Placement | null {
  const base = clampPlacement(candidate);
  if (checkShipPlacement(fleet, base) === null) return base;
  let best: Placement | null = null;
  let bestDist = Infinity;
  for (let dr = -SNAP_RADIUS; dr <= SNAP_RADIUS; dr++) {
    for (let dc = -SNAP_RADIUS; dc <= SNAP_RADIUS; dc++) {
      const dist = dr * dr + dc * dc;
      if (dist === 0 || dist >= bestDist || dist > SNAP_RADIUS * SNAP_RADIUS) continue;
      const p = { ...base, origin: { row: base.origin.row + dr, col: base.origin.col + dc } };
      if (checkShipPlacement(fleet, p) !== null) continue;
      best = p;
      bestDist = dist;
    }
  }
  return best;
}

export type DropPreview = {
  /** Bırakılırsa gerçekten oluşacak konum (geçersizse tahtaya sığdırılmış hali). */
  readonly placement: Placement;
  /** Tahta içinde kalan hücreler. */
  readonly cells: Coord[];
  readonly valid: boolean;
};

/** Önizleme bırakmanın sonucunu birebir gösterir (sığdırma ve kaydırma dahil). */
export function dropPreview(state: PlacementState, ship: ShipType, origin: Coord): DropPreview {
  const candidate = candidateFor(state, ship, origin);
  const resolved = resolvePlacement(state.fleet, candidate);
  const placement = resolved ?? clampPlacement(candidate);
  return { placement, cells: shipCells(placement).filter(inBounds), valid: resolved !== null };
}

/** Dokunuş önizlemesi: seçili (yoksa sıradaki) gemi bu kareye konursa nereye oturur. */
export function tapPreview(state: PlacementState, cell: Coord): DropPreview | null {
  const ship = state.selected ?? nextUnplaced(state.fleet);
  if (!ship) return null;
  return dropPreview(state, ship, originFromGrab(cell, centerOffset(ship), state.orientation));
}

/** Hücredeki gemi. */
export function shipAt(fleet: Fleet, cell: Coord): Placement | null {
  return fleet.find((p) => shipCells(p).some((c) => sameCoord(c, cell))) ?? null;
}

/** Sürüklemeye geminin hangi hücresinden tutulduğu (baştan itibaren). */
export function grabOffset(placement: Placement, cell: Coord): number {
  return Math.max(
    0,
    shipCells(placement).findIndex((c) => sameCoord(c, cell)),
  );
}

/** İmlecin altındaki hücre ve tutma noktasından geminin origin'i. */
export function originFromGrab(cell: Coord, offset: number, orientation: Orientation): Coord {
  return orientation === 'horizontal'
    ? { row: cell.row, col: cell.col - offset }
    : { row: cell.row - offset, col: cell.col };
}
