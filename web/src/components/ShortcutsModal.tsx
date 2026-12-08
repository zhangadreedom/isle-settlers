import { createSignal, For, onCleanup, type JSX } from 'solid-js';
import { isMuted, onMuteChange, toggleMute } from '../audio/sound';
import type { BoardRenderer } from '../board/BoardRenderer';
import { isAdvisorEnabled, onAdvisorChange, toggleAdvisor } from '../game/advisor';
import { locale, setLocale, t, toggleLocale } from '../i18n';
import {
  applyBoardBackdrop,
  applyBoardTheme,
  applyEcoMotion,
  BACKDROP_CYCLE,
  BACKDROP_LABEL,
  boardBackdrop,
  boardTheme,
  ecoMotion,
  THEME_LABEL,
  THEME_ORDER,
} from './Hud';
import { Modal } from './bits';

export const COLORBLIND_STORAGE_KEY = 'isle.colorblind';

/** Safely reads persisted colorblind mode (`'isle.colorblind'`) without BoardRenderer coupling. */
export function readColorblindPref(): boolean {
  try {
    if (typeof window !== 'undefined') {
      const raw = window.localStorage.getItem(COLORBLIND_STORAGE_KEY);
      return raw === '1' || raw === 'true';
    }
  } catch {
    // Sandboxed iframes (`dist-embed`) throw SecurityError on localStorage access.
  }
  return false;
}

/** Safely persists colorblind mode (`'isle.colorblind'`) to `localStorage`. */
export function writeColorblindPref(enabled: boolean): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(COLORBLIND_STORAGE_KEY, enabled ? '1' : '0');
    }
  } catch {
    // Ignore blocked storage.
  }
}

/** Compact language switch button matching `ThemeToggle` / `SoundToggle` in topbars. */
export function LangToggle(props: { class?: string }) {
  return (
    <button
      type="button"
      class={props.class ?? 'ghost'}
      data-testid="lang-toggle"
      aria-label={t('切换到英文界面 (Switch to English)', 'Switch to Chinese (切换到中文界面)')}
      title={t('切换语言 / Switch Language', 'Switch Language / 切换语言')}
      onClick={() => toggleLocale()}
    >
      {locale() === 'zh' ? 'EN' : '中文'}
    </button>
  );
}

export interface ShortcutsModalProps {
  renderer?: BoardRenderer;
  colorblind?: boolean;
  onToggleColorblind?: () => void;
  onClose: () => void;
}

interface ShortcutItem {
  readonly keys: readonly string[];
  readonly sep?: string;
  readonly zh: string;
  readonly en: string;
}

const SHORTCUT_ITEMS: readonly ShortcutItem[] = [
  {
    keys: ['Space'],
    zh: '掷骰子 / 回放播放暂停',
    en: 'Roll Dice / Play-Pause Replay',
  },
  {
    keys: ['E'],
    zh: '结束当前回合',
    en: 'End Turn',
  },
  {
    keys: ['1', '2', '3'],
    sep: '/',
    zh: '切换建造：道路 / 村庄 / 城市',
    en: 'Build Road / Settlement / City',
  },
  {
    keys: ['4'],
    zh: '造船（航海）或造桥（商队）',
    en: 'Build Ship / Bridge',
  },
  {
    keys: ['T'],
    zh: '打开/关闭交易面板',
    en: 'Toggle Trade Panel',
  },
  {
    keys: ['R'],
    zh: '打开规则速查卡',
    en: 'Open Rules Reference',
  },
  {
    keys: ['?'],
    zh: '打开设置与快捷键面板',
    en: 'Open Settings & Shortcuts',
  },
  {
    keys: ['M'],
    zh: '静音 / 开启桌游音效',
    en: 'Mute / Unmute Sound',
  },
  {
    keys: ['Esc'],
    zh: '取消当前建造模式或关闭弹窗',
    en: 'Cancel Mode / Close Modal',
  },
  {
    keys: ['+', '-', '0'],
    sep: '/',
    zh: '放大微距 / 缩小 / 复位视角（滚轮指向缩放、右键平移）',
    en: 'Macro Zoom In / Out / Reset (Wheel to cursor, Right-drag pan)',
  },
  {
    keys: ['←', '→'],
    sep: '/',
    zh: '回放模式单步后退 / 前进',
    en: 'Step Replay Back / Forward',
  },
];

const KEYCAP_STYLE: JSX.CSSProperties = {
  display: 'inline-flex',
  'align-items': 'center',
  'justify-content': 'center',
  'min-width': '24px',
  height: '22px',
  padding: '0 6px',
  'border-radius': '5px',
  background: 'var(--input-bg)',
  border: '1px solid rgba(58, 44, 24, 0.22)',
  'box-shadow': 'inset 0 -2px 0 rgba(58, 44, 24, 0.12)',
  'font-family': 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  'font-size': '11.5px',
  'font-weight': '700',
  color: 'var(--accent)',
  'line-height': '1',
  'white-space': 'nowrap',
};

const SETTING_ROW_STYLE: JSX.CSSProperties = {
  display: 'flex',
  'flex-wrap': 'wrap',
  'align-items': 'center',
  'justify-content': 'space-between',
  gap: '8px 12px',
};

const DIVIDER_ROW_STYLE: JSX.CSSProperties = {
  ...SETTING_ROW_STYLE,
  'padding-top': '6px',
  'border-top': '1px solid var(--divider-line)',
};

export function ShortcutsModal(props: ShortcutsModalProps) {
  const [fallbackColorblind, setFallbackColorblind] = createSignal(readColorblindPref());
  const [muted, setMuted] = createSignal(isMuted());
  const [advisor, setAdvisor] = createSignal(isAdvisorEnabled());

  onCleanup(onMuteChange(setMuted));
  onCleanup(onAdvisorChange(setAdvisor));

  const isColorblind = () =>
    props.colorblind !== undefined ? props.colorblind : fallbackColorblind();

  const handleSetColorblind = (want: boolean) => {
    if (isColorblind() === want) return;
    if (props.onToggleColorblind) {
      props.onToggleColorblind();
    } else {
      writeColorblindPref(want);
      setFallbackColorblind(want);
    }
  };

  return (
    <Modal
      title={t('设置与快捷键', 'Settings & Shortcuts')}
      onClose={props.onClose}
      wide
    >
      <section data-testid="visual-audio-settings-section">
        <h4>{t('画面与音效', 'Visuals & Audio')}</h4>
        <div class="rules-box" style={{ gap: '6px', padding: '8px 11px' }}>
          <div style={SETTING_ROW_STYLE}>
            <div style={{ display: 'flex', 'flex-direction': 'column', gap: '1px' }}>
              <span style={{ 'font-weight': '600' }}>{t('3D 光影氛围', 'Lighting Mood')}</span>
              <span class="muted small">
                {t('切换晴日海岛、黄昏暖阳或星夜桌灯', 'Switch between Day, Sunset, and Night lighting')}
              </span>
            </div>
            <div class="seg small" role="group" aria-label={t('3D 光影氛围', 'Lighting Mood')}>
              <For each={THEME_ORDER}>
                {(th) => (
                  <button
                    type="button"
                    aria-pressed={boardTheme() === th}
                    classList={{ on: boardTheme() === th }}
                    onClick={() => applyBoardTheme(th, props.renderer)}
                  >
                    {t(THEME_LABEL[th].zh, THEME_LABEL[th].en)}
                  </button>
                )}
              </For>
            </div>
          </div>

          <div style={DIVIDER_ROW_STYLE}>
            <div style={{ display: 'flex', 'flex-direction': 'column', gap: '1px' }}>
              <span style={{ 'font-weight': '600' }}>{t('外围场景', 'Outer Scene')}</span>
              <span class="muted small">
                {t('胡桃桌案 / 羊皮海图（配 3D 实体桌游件）、生态群岛远景或极简远海', 'Walnut Desk / Portolan Chart (3D tabletop props), Living Archipelago, or Ocean')}
              </span>
            </div>
            <div class="seg small" role="group" aria-label={t('外围场景', 'Outer Scene')}>
              <For each={BACKDROP_CYCLE}>
                {(bd) => (
                  <button
                    type="button"
                    aria-pressed={boardBackdrop() === bd}
                    classList={{ on: boardBackdrop() === bd }}
                    onClick={() => applyBoardBackdrop(bd, props.renderer)}
                  >
                    {t(BACKDROP_LABEL[bd].zh, BACKDROP_LABEL[bd].en)}
                  </button>
                )}
              </For>
            </div>
          </div>

          <div style={DIVIDER_ROW_STYLE}>
            <div style={{ display: 'flex', 'flex-direction': 'column', gap: '1px' }}>
              <span style={{ 'font-weight': '600' }}>{t('微缩生态动效与音效', 'Motion & Sound')}</span>
              <span class="muted small">
                {t('风车/海浪动效（空闲自动省电）与桌游合成音效', 'Eco-animations (idle power-save) & tabletop SFX')}
              </span>
            </div>
            <div class="row" style={{ gap: '6px' }}>
              <div class="seg small" role="group" aria-label={t('微缩生态动效', 'Eco Motion')}>
                <button
                  type="button"
                  aria-pressed={ecoMotion()}
                  classList={{ on: ecoMotion() }}
                  onClick={() => applyEcoMotion(true, props.renderer)}
                >
                  {t('动效开', 'Motion')}
                </button>
                <button
                  type="button"
                  aria-pressed={!ecoMotion()}
                  classList={{ on: !ecoMotion() }}
                  onClick={() => applyEcoMotion(false, props.renderer)}
                >
                  {t('静景', 'Still')}
                </button>
              </div>
              <div class="seg small" role="group" aria-label={t('桌游音效', 'Sound')}>
                <button
                  type="button"
                  aria-pressed={!muted()}
                  classList={{ on: !muted() }}
                  onClick={() => muted() && setMuted(toggleMute())}
                >
                  {t('音效开', 'Sound')}
                </button>
                <button
                  type="button"
                  aria-pressed={muted()}
                  classList={{ on: muted() }}
                  onClick={() => !muted() && setMuted(toggleMute())}
                >
                  {t('静音', 'Muted')}
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section data-testid="a11y-settings-section">
        <h4>{t('新手辅助、语言与无障碍', 'Guidance, Language & Accessibility')}</h4>
        <div class="rules-box" style={{ gap: '6px', padding: '8px 11px' }}>
          <div style={SETTING_ROW_STYLE}>
            <div style={{ display: 'flex', 'flex-direction': 'column', gap: '1px' }}>
              <span style={{ 'font-weight': '600' }}>{t('开局选点参谋', 'Setup Advisor')}</span>
              <span class="muted small">
                {t('单机开局建村时在棋盘标注 S/A/B 高产推荐点位', 'Highlights top S/A/B starting vertices in solo games')}
              </span>
            </div>
            <div class="seg small" role="group" aria-label={t('开局选点参谋', 'Setup Advisor')}>
              <button
                type="button"
                aria-pressed={advisor()}
                classList={{ on: advisor() }}
                onClick={() => !advisor() && toggleAdvisor()}
              >
                {t('开启推荐', 'On')}
              </button>
              <button
                type="button"
                aria-pressed={!advisor()}
                classList={{ on: !advisor() }}
                onClick={() => advisor() && toggleAdvisor()}
              >
                {t('关闭', 'Off')}
              </button>
            </div>
          </div>

          <div style={DIVIDER_ROW_STYLE}>
            <div style={{ display: 'flex', 'flex-direction': 'column', gap: '1px' }}>
              <span style={{ 'font-weight': '600' }}>{t('界面语言', 'Language')}</span>
              <span class="muted small">
                {t('即时切换全局界面语言', 'Instantly switch UI display language')}
              </span>
            </div>
            <div class="seg small" role="group" aria-label={t('界面语言', 'Language')}>
              <button
                type="button"
                data-testid="lang-zh"
                aria-pressed={locale() === 'zh'}
                classList={{ on: locale() === 'zh' }}
                onClick={() => setLocale('zh')}
              >
                中文
              </button>
              <button
                type="button"
                data-testid="lang-en"
                aria-pressed={locale() === 'en'}
                classList={{ on: locale() === 'en' }}
                onClick={() => setLocale('en')}
              >
                English
              </button>
            </div>
          </div>

          <div style={DIVIDER_ROW_STYLE}>
            <div style={{ display: 'flex', 'flex-direction': 'column', gap: '1px' }}>
              <span style={{ 'font-weight': '600' }}>
                {t('色盲高对比纹章模式', 'Colorblind Symbols')}
              </span>
              <span class="muted small">
                {t(
                  '为各阵营棋子叠加几何徽记，并在地形格显示高对比文字标',
                  'Adds geometric player crests and high-contrast terrain text labels',
                )}
              </span>
            </div>
            <div
              class="seg small"
              role="group"
              aria-label={t('色盲高对比纹章模式', 'Colorblind Symbols')}
            >
              <button
                type="button"
                data-testid="colorblind-off"
                aria-pressed={!isColorblind()}
                classList={{ on: !isColorblind() }}
                onClick={() => handleSetColorblind(false)}
              >
                {t('关闭', 'Off')}
              </button>
              <button
                type="button"
                data-testid="colorblind-on"
                aria-pressed={isColorblind()}
                classList={{ on: isColorblind() }}
                onClick={() => handleSetColorblind(true)}
              >
                {t('开启（几何徽记 + 文字标）', 'On (Symbols + Labels)')}
              </button>
            </div>
          </div>
        </div>
      </section>

      <section data-testid="keyboard-shortcuts-section">
        <h4>{t('键盘快捷键速查', 'Keyboard Shortcuts')}</h4>
        <div
          class="rules-box"
          style={{
            display: 'grid',
            'grid-template-columns': 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: '6px 10px',
            padding: '9px 11px',
          }}
        >
          <For each={SHORTCUT_ITEMS}>
            {(item) => (
              <div
                style={{
                  display: 'flex',
                  'align-items': 'center',
                  gap: '8px',
                  padding: '4px 6px',
                  'border-radius': '6px',
                  background: 'var(--input-bg)',
                  border: '1px solid var(--divider-line)',
                }}
              >
                <span
                  style={{
                    display: 'inline-flex',
                    'align-items': 'center',
                    gap: '3px',
                    flex: 'none',
                  }}
                >
                  <For each={item.keys}>
                    {(k, idx) => (
                      <>
                        {idx() > 0 && item.sep ? (
                          <span class="muted small" style={{ 'font-size': '11px' }}>
                            {item.sep}
                          </span>
                        ) : null}
                        <kbd style={KEYCAP_STYLE}>{k}</kbd>
                      </>
                    )}
                  </For>
                </span>
                <span class="small" style={{ color: 'var(--text)', 'line-height': '1.3' }}>
                  {t(item.zh, item.en)}
                </span>
              </div>
            )}
          </For>
        </div>
      </section>

      <footer>
        <span class="muted small">
          {t(
            '提示：对局中按 ? 可随时打开本面板',
            'Tip: Press ? anytime in-game to open this panel',
          )}
        </span>
        <button type="button" class="primary" onClick={props.onClose}>
          {t('完成', 'Done')}
        </button>
      </footer>
    </Modal>
  );
}
