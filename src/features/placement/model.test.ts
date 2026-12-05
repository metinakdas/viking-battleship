import { describe, expect, it } from 'vitest';

import { isValidFleet, type Fleet } from '@/game';

import {
  centerOffset,
  clampPlacement,
  dropPreview,
  grabOffset,
  initialPlacement,
  isComplete,
  originFromGrab,
  placementReducer,
  resolvePlacement,
  shipAt,
  tapPreview,
  unplacedShips,
  type PlacementAction,
  type PlacementState,
} from './model';

const run = (...actions: PlacementAction[]): PlacementState =>
  actions.reduce(placementReducer, initialPlacement);
const at = (row: number, col: number) => ({ row, col });
/** Beş gemi üst satırlarda dikey, aralarında birer sütun: yakında boş yer yok. */
const packed: PlacementState = {
  ...initialPlacement,
  selected: null,
  fleet: [
    { ship: 'galleon', origin: { row: 0, col: 0 }, orientation: 'vertical' },
    { ship: 'frigate', origin: { row: 0, col: 2 }, orientation: 'vertical' },
    { ship: 'corvette', origin: { row: 0, col: 4 }, orientation: 'vertical' },
    { ship: 'brig', origin: { row: 0, col: 6 }, orientation: 'vertical' },
    { ship: 'sloop', origin: { row: 0, col: 8 }, orientation: 'vertical' },
  ],
};
const cellsOf = (s: PlacementState, ship: string) => s.fleet.find((p) => p.ship === ship);

describe('dokunarak yerleştirme', () => {
  it('başlangıç: boş filo, ilk gemi (galleon) seçili, yatay', () => {
    expect(initialPlacement).toMatchObject({
      fleet: [],
      selected: 'galleon',
      orientation: 'horizontal',
    });
  });

  it('kareye dokunmak seçili gemiyi ortası o karede olacak şekilde tek adımda yerleştirir', () => {
    const s = run({ type: 'place', cell: at(4, 4) });
    // Kalyon 5 kare: ortası (2. indeks) E5'te → C5–G5.
    expect(cellsOf(s, 'galleon')).toEqual({
      ship: 'galleon',
      origin: at(4, 2),
      orientation: 'horizontal',
    });
    expect(s.problem).toBeNull();
  });

  it('yerleşince sıradaki gemi otomatik seçilir; beş hızlı dokunuşla filo tamam', () => {
    const s1 = run({ type: 'place', cell: at(0, 2) });
    expect(s1.selected).toBe('frigate');
    expect(unplacedShips(s1.fleet)).toEqual(['frigate', 'corvette', 'brig', 'sloop']);
    const s = [at(2, 2), at(4, 2), at(6, 2), at(8, 2)]
      .map((cell): PlacementAction => ({ type: 'place', cell }))
      .reduce(placementReducer, s1);
    expect(isComplete(s.fleet)).toBe(true);
    expect(isValidFleet(s.fleet)).toBe(true);
    expect(s.selected).toBeNull();
  });

  it('kenara dokununca taşan gemi tahtanın içine sığdırılır', () => {
    const s = run({ type: 'place', cell: at(0, 9) });
    expect(cellsOf(s, 'galleon')?.origin).toEqual(at(0, 5)); // F1–J1
    const v = run({ type: 'rotate' }, { type: 'place', cell: at(9, 0) });
    expect(cellsOf(v, 'galleon')).toMatchObject({ origin: at(5, 0), orientation: 'vertical' });
  });

  it('çakışan dokunuş en yakın geçerli konuma kayar', () => {
    const base = run({ type: 'place', cell: at(0, 2) }); // A1–E1
    // Fırkateyn A2'ye: kalyona değer → bir satır aşağı (A3) kayar.
    const s = placementReducer(base, { type: 'place', cell: at(1, 1) });
    expect(cellsOf(s, 'frigate')?.origin).toEqual(at(2, 0));
    expect(s.selected).toBe('corvette');
  });

  it('yakında geçerli yer yoksa filo değişmez, sebep gösterilir ve gemi seçili kalır', () => {
    // Tahtayı dikey gemilerle doldur: ortada boşluk kalmasın.
    const fleet: Fleet = [
      { ship: 'galleon', origin: at(0, 0), orientation: 'vertical' },
      { ship: 'corvette', origin: at(6, 0), orientation: 'vertical' },
      { ship: 'brig', origin: at(0, 2), orientation: 'vertical' },
      { ship: 'sloop', origin: at(4, 2), orientation: 'vertical' },
    ];
    const s: PlacementState = { ...initialPlacement, fleet, selected: 'frigate' };
    const r = placementReducer(s, { type: 'place', cell: at(4, 1) });
    expect(r.fleet).toBe(fleet);
    expect(r.problem).toBe('overlap');
    expect(r.selected).toBe('frigate');
  });

  it('seçim bırakılmışsa dokunuş sıradaki yerleşmemiş gemiyi yerleştirir', () => {
    const s = run({ type: 'select', ship: null }, { type: 'place', cell: at(5, 5) });
    expect(s.fleet.map((p) => p.ship)).toEqual(['galleon']);
  });

  it('filo tamamken boş kareye dokunmak hiçbir şeyi oynatmaz', () => {
    const r = run({ type: 'random', seed: 3 });
    expect(placementReducer(r, { type: 'place', cell: at(0, 0) })).toBe(r);
  });

  it('başarılı işlem eski sorunu temizler', () => {
    const bad = { ...initialPlacement, problem: 'touching' as const };
    expect(placementReducer(bad, { type: 'place', cell: at(5, 5) }).problem).toBeNull();
  });
});

describe('sürükle-bırak', () => {
  it('listeden bırakılan gemi yerleşir, seçili gemi değişmez', () => {
    const s = run({ type: 'drop', ship: 'corvette', origin: at(3, 3) });
    expect(cellsOf(s, 'corvette')?.origin).toEqual(at(3, 3));
    expect(s.selected).toBe('galleon');
  });

  it('seçili gemi sürüklenip bırakılınca sıradakine geçilir', () => {
    const s = run({ type: 'drop', ship: 'galleon', origin: at(0, 0) });
    expect(s.selected).toBe('frigate');
  });

  it('tahtadaki gemiyi taşımak: yön korunur, seçim taşınan gemiye geçmez (sabit kalır)', () => {
    const s = run(
      { type: 'rotate' },
      { type: 'place', cell: at(2, 0) }, // A1–A5 dikey
      { type: 'drop', ship: 'galleon', origin: at(2, 5) },
    );
    expect(cellsOf(s, 'galleon')).toEqual({
      ship: 'galleon',
      origin: at(2, 5),
      orientation: 'vertical',
    });
    expect(s.selected).toBe('frigate');
  });

  it('taşan bırakma sığdırılır', () => {
    const s = run({ type: 'drop', ship: 'galleon', origin: at(9, 8) });
    expect(cellsOf(s, 'galleon')?.origin).toEqual(at(9, 5));
  });

  it('geçersiz bırakmada taşınan gemi eski yerinde kalır', () => {
    const r = placementReducer(packed, { type: 'drop', ship: 'sloop', origin: at(0, 3) });
    expect(r.fleet).toBe(packed.fleet);
    expect(r.problem).toBe('touching');
    expect(r.selected).toBeNull();
  });

  it('başarısız liste bırakması gemiyi seçer (bir dokunuşla yerleştirilebilsin)', () => {
    const fleet: Fleet = [
      { ship: 'galleon', origin: at(0, 0), orientation: 'vertical' },
      { ship: 'frigate', origin: at(6, 0), orientation: 'vertical' },
      { ship: 'brig', origin: at(0, 2), orientation: 'vertical' },
      { ship: 'sloop', origin: at(4, 2), orientation: 'vertical' },
    ];
    const s: PlacementState = { ...initialPlacement, fleet, selected: null };
    const r = placementReducer(s, { type: 'drop', ship: 'corvette', origin: at(4, 0) });
    expect(r.fleet).toBe(fleet);
    expect(r.problem).not.toBeNull();
    expect(r.selected).toBe('corvette');
  });
});

describe('gemiyi geri alma ve döndürme', () => {
  it('listede yerleşmiş gemiye dokunmak onu tahtadan alır ve seçer', () => {
    const s = run({ type: 'place', cell: at(0, 2) }, { type: 'select', ship: 'galleon' });
    expect(s.fleet).toEqual([]);
    expect(s.selected).toBe('galleon');
    const again = placementReducer(s, { type: 'place', cell: at(6, 4) });
    expect(cellsOf(again, 'galleon')?.origin).toEqual(at(6, 2));
    expect(again.selected).toBe('frigate');
  });

  it('kaldır: gemi filodan çıkar ve seçilir', () => {
    const s = run({ type: 'place', cell: at(0, 2) }, { type: 'remove', ship: 'galleon' });
    expect(s.fleet).toEqual([]);
    expect(s.selected).toBe('galleon');
  });

  it('döndür: seçili (yerleşmemiş) geminin yönü değişir', () => {
    expect(run({ type: 'rotate' }).orientation).toBe('vertical');
    expect(run({ type: 'rotate' }, { type: 'rotate' }).orientation).toBe('horizontal');
  });

  it('yerleşmiş gemiye dokunmak onu yerinde döndürür; seçim sıradaki gemide kalır', () => {
    const s = run({ type: 'place', cell: at(3, 4) }, { type: 'rotate', ship: 'galleon' });
    expect(cellsOf(s, 'galleon')).toMatchObject({ origin: at(3, 2), orientation: 'vertical' });
    expect(s.selected).toBe('frigate');
    expect(s.orientation).toBe('horizontal');
  });

  it('kenarda dönen gemi tahtaya sığdırılır', () => {
    const s = run({ type: 'place', cell: at(8, 4) }, { type: 'rotate', ship: 'galleon' });
    expect(cellsOf(s, 'galleon')).toMatchObject({ origin: at(5, 2), orientation: 'vertical' });
  });

  it('döndürülemeyen gemi yerinde kalır, sorun bildirilir', () => {
    const r = placementReducer(packed, { type: 'rotate', ship: 'frigate' });
    expect(r.fleet).toBe(packed.fleet);
    expect(r.problem).not.toBeNull();
  });

  it('seçili yokken döndürme etkisiz', () => {
    const s = run({ type: 'select', ship: null });
    expect(placementReducer(s, { type: 'rotate' })).toBe(s);
  });

  it('rastgele diz: tam ve geçerli filo, seçim yok; temizle: başa döner, yön korunur', () => {
    const r = run({ type: 'random', seed: 5 });
    expect(isComplete(r.fleet)).toBe(true);
    expect(isValidFleet(r.fleet)).toBe(true);
    expect(r.selected).toBeNull();
    const c = placementReducer({ ...r, orientation: 'vertical' }, { type: 'clear' });
    expect(c).toEqual({ ...initialPlacement, orientation: 'vertical' });
  });
});

describe('önizleme ve yardımcılar', () => {
  it('önizleme bırakmanın sonucunu gösterir: taşan gemi sığdırılmış ve geçerli', () => {
    const p = dropPreview(initialPlacement, 'galleon', at(0, 7));
    expect(p.valid).toBe(true);
    expect(p.placement.origin).toEqual(at(0, 5));
    expect(p.cells).toHaveLength(5);
  });

  it('dokunuş önizlemesi seçili gemiyi ortalar; filo tamamsa yok', () => {
    expect(tapPreview(initialPlacement, at(4, 4))?.placement.origin).toEqual(at(4, 2));
    expect(tapPreview(run({ type: 'random', seed: 1 }), at(4, 4))).toBeNull();
  });

  it('clampPlacement ve resolvePlacement', () => {
    expect(
      clampPlacement({ ship: 'frigate', origin: at(-2, 9), orientation: 'horizontal' }).origin,
    ).toEqual(at(0, 6));
    const fleet: Fleet = [{ ship: 'galleon', origin: at(0, 0), orientation: 'horizontal' }];
    expect(
      resolvePlacement(fleet, { ship: 'sloop', origin: at(0, 1), orientation: 'horizontal' }),
    ).toEqual({ ship: 'sloop', origin: at(2, 1), orientation: 'horizontal' });
  });

  it('centerOffset: tek boyda tam orta, çift boyda baş tarafa yakın', () => {
    expect(centerOffset('galleon')).toBe(2);
    expect(centerOffset('frigate')).toBe(1);
    expect(centerOffset('corvette')).toBe(1);
    expect(centerOffset('sloop')).toBe(0);
  });

  it('shipAt ve grabOffset', () => {
    const s = run({ type: 'drop', ship: 'galleon', origin: at(2, 1) });
    const p = shipAt(s.fleet, at(2, 4));
    expect(p?.ship).toBe('galleon');
    expect(grabOffset(p!, at(2, 4))).toBe(3);
    expect(shipAt(s.fleet, at(3, 4))).toBeNull();
  });

  it('originFromGrab: tutma noktası sabit kalır', () => {
    expect(originFromGrab(at(5, 6), 3, 'horizontal')).toEqual(at(5, 3));
    expect(originFromGrab(at(5, 6), 2, 'vertical')).toEqual(at(3, 6));
  });
});
