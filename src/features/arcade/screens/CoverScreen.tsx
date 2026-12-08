import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { t } from '@/i18n';

import { GridBoard } from '../GridBoard';
import { SettingsButton } from '../chrome';
import { Hud, Panel, Stage, Txt, Blink, useLayout } from '../kit';
import { M, MButton, MGearButton, MLangButton, MScreen } from '../mobile';
import { A, DIM, hudShadow, titleShadow, themed } from '../theme';
import { isTypingTarget, useScreenKeys } from '../useScreenKeys';
import { PhoneGrid } from './InfoScreens';

/** Kapaktaki demo ızgara: tasarım dosyasındaki veri birebir. */
const DEMO = {
  C: 16,
  ships: [
    [1, 1, 5, 0, ''],
    [7, 2, 4, 1, ''],
    [1, 6, 3, 0, ''],
    [4, 4, 2, 1, ''],
  ],
  hit: [
    [2, 1],
    [3, 1],
    [7, 3],
  ],
  miss: [
    [0, 0],
    [6, 0],
    [4, 2],
    [1, 4],
    [7, 7],
    [3, 8],
  ],
  aim: [5, 6],
} as const;

/** Kapak: "PRESS START". Tıklama ya da herhangi bir tuş → devam. */
export function CoverScreen({
  score,
  hiScore,
  onStart,
}: {
  score: string;
  hiScore: string;
  onStart: () => void;
}) {
  const { portrait, phone } = useLayout();
  // Telefon: demo ızgaranın sığacağı kutu (logo ve yazılardan kalan alan).
  const [box, setBox] = useState({ w: 0, h: 0 });

  // Yalnızca kapak odaktayken: kapak yığında gizli kalır, sonraki ekranlarda tuşları yakalamasın.
  useScreenKeys((e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e)) return;
    // Tab odak gezmek, Esc pencere kapatmak içindir; tek başına basılan değiştirici tuşlar da
    // oyunu başlatmaz (klavyeyle gezen biri kapaktaki düğmelere ulaşabilsin).
    if (NOT_START_KEYS.has(e.key)) return;
    e.preventDefault();
    onStart();
  });

  if (phone) {
    // Izgara kutuya sığar, 10'un katı (keskin hücreler); çok kısa ekranda çizilmez.
    const grid = Math.floor((Math.min(box.w, box.h) - 4 * M.border - 6) / 10) * 10;
    return (
      <MScreen
        titleNode={<CoverHud score={score} hiScore={hiScore} />}
        right={
          <>
            <MLangButton />
            <MGearButton />
          </>
        }
        scroll={false}
        dim={DIM.cover}
        footer={
          <MButton
            size={M.press.title}
            label={t('arcade.cover.start')}
            onPress={onStart}
            style={ps.start}
            textStyle={ps.ltr}
          />
        }
      >
        {/* Arcade kapağı: boş alana dokunmak da oyunu başlatır (erişilebilir yol alttaki düğme). */}
        <Pressable style={ps.body} onPress={onStart} focusable={false} accessible={false}>
          <Txt
            font="press"
            size={40}
            lh={1.25}
            ls={2}
            align="center"
            color={A.yellow}
            shadow={titleShadow(3).textShadow}
            accessibilityRole="header"
            style={ps.ltr}
          >
            {'AMİRAL\nBATTI'}
          </Txt>
          <Txt size={M.vt.big} lh={1.1} align="center" color={A.hud} shadow={hudShadow.textShadow}>
            {t('arcade.cover.description')}
          </Txt>
          <View style={ps.chips}>
            {[t('arcade.cover.chip1'), t('arcade.cover.chip2'), t('arcade.cover.chip3')].map(
              (c) => (
                <View key={c} style={ps.chip}>
                  <Txt size={M.vt.small} lh={1}>
                    {c}
                  </Txt>
                </View>
              ),
            )}
          </View>
          <View
            style={ps.gridBox}
            onLayout={(e) =>
              setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })
            }
          >
            {grid >= 120 ? <PhoneGrid size={grid} config={DEMO} frameColor={A.text} /> : null}
          </View>
        </Pressable>
      </MScreen>
    );
  }

  return (
    <Stage dim={DIM.cover}>
      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={onStart}
        accessibilityRole="button"
        accessibilityLabel={t('arcade.cover.start')}
      >
        <Panel style={portrait ? styles.panelP : styles.panel}>
          <Txt
            font="press"
            size={portrait ? 64 : 96}
            lh={1.25}
            ls={4}
            color={A.yellow}
            shadow={titleShadow(6).textShadow}
            accessibilityRole="header"
          >
            {'AMİRAL\nBATTI'}
          </Txt>
          <Txt size={portrait ? 34 : 40} lh={1.15} color={A.textSoft}>
            {t('arcade.cover.description')}
          </Txt>
          <View style={styles.chips}>
            {[t('arcade.cover.chip1'), t('arcade.cover.chip2'), t('arcade.cover.chip3')].map(
              (c) => (
                <View key={c} style={styles.chip}>
                  <Txt size={32} lh={1}>
                    {c}
                  </Txt>
                </View>
              ),
            )}
          </View>
        </Panel>

        {portrait ? (
          <GridBoard left={110} top={660} size={500} config={DEMO} frameColor={A.text} />
        ) : (
          <GridBoard left={1176} top={216} size={640} config={DEMO} frameColor={A.text} />
        )}

        <Blink ms={500}>
          {(on) => (
            <Txt
              font="press"
              size={24}
              align="center"
              color={A.yellow}
              shadow={hudShadow.textShadow}
              style={[portrait ? styles.startP : styles.start, { opacity: on ? 1 : 0 }]}
            >
              {t('arcade.cover.start')}
            </Txt>
          )}
        </Blink>
        <Hud label="1UP" value={score} style={portrait ? styles.hudLeftP : styles.hudLeft} />
        {portrait ? null : (
          <Hud label="HI-SCORE" value={hiScore} align="right" style={styles.hudRight} />
        )}
      </Pressable>
      <SettingsButton style={portrait ? { right: 20, top: 24 } : undefined} />
    </Stage>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    panel: {
      position: 'absolute',
      left: 96,
      top: 176,
      width: 928,
      padding: 56,
      gap: 32,
    },
    panelP: { position: 'absolute', left: 20, top: 110, width: 680, padding: 36, gap: 24 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 16 },
    chip: {
      backgroundColor: A.input,
      borderWidth: 4,
      borderColor: A.line,
      paddingVertical: 12,
      paddingHorizontal: 18,
    },
    start: { position: 'absolute', left: 1176, top: 888, width: 640 },
    hudLeft: { position: 'absolute', left: 96, top: 48, width: 480 },
    hudLeftP: { position: 'absolute', left: 24, top: 40, width: 500 },
    startP: { position: 'absolute', left: 20, top: 1200, width: 680 },
    hudRight: { position: 'absolute', left: 1080, top: 48, width: 480 },
  }),
);

/** Telefon üst çubuğu: 1UP ve HI-SCORE iki satır (çubuk opak panel; HUD beyazı yerine yazı rengi). */
function CoverHud({ score, hiScore }: { score: string; hiScore: string }) {
  return (
    <View style={ps.hud}>
      {(
        [
          ['1UP', score],
          ['HI-SCORE', hiScore],
        ] as const
      ).map(([label, value]) => (
        <Txt
          key={label}
          font="press"
          size={M.press.label}
          lh={1.4}
          numberOfLines={1}
          style={ps.ltr}
        >
          <Txt font="press" size={M.press.label} color={A.red}>
            {label}
          </Txt>
          {' ' + value}
        </Txt>
      ))}
    </View>
  );
}

const ps = themed(() =>
  StyleSheet.create({
    ltr: { writingDirection: 'ltr' },
    hud: { gap: 2 },
    body: { flex: 1, alignItems: 'center', gap: 14 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 },
    chip: {
      backgroundColor: A.input,
      borderWidth: M.border,
      borderColor: A.line,
      paddingVertical: 6,
      paddingHorizontal: 10,
    },
    gridBox: {
      flex: 1,
      minHeight: 0,
      alignSelf: 'stretch',
      alignItems: 'center',
      justifyContent: 'center',
    },
    start: { minHeight: 60 },
  }),
);

const NOT_START_KEYS = new Set([
  'Tab',
  'Escape',
  'Shift',
  'Control',
  'Alt',
  'Meta',
  'CapsLock',
  'AltGraph',
  'ContextMenu',
]);
