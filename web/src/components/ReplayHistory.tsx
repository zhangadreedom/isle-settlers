import { createMemo, createSignal, For, Show } from 'solid-js';
import { EMBEDDED } from '../embed';
import { localReplayHistory } from '../game/replay-history';
import { t } from '../i18n';
import { Modal } from './bits';

function buildReplayRows() {
  return localReplayHistory().map(({ savedAt, record }) => {
    const winner = record.players[record.winner!];
    const sea =
      record.config.scenario === 'Archipelago'
        ? '航海 · '
        : record.config.scenario === 'FogIslands'
          ? '迷雾 · '
          : record.config.scenario === 'FourIslands'
            ? '四岛 · '
            : record.config.scenario === 'Citadels'
              ? '城邦 · '
              : record.config.scenario === 'Fishermen'
                ? '渔场 · '
                : record.config.scenario === 'Caravans'
                  ? '商队 · '
                  : record.config.scenario === 'Explorers'
                    ? '远洋 · '
                    : '经典 · ';
    const winnerLabel = winner?.name || `AI ${(record.winner ?? 0) + 1}`;
    const description = `${sea}${record.players.length} 人 · ${winnerLabel}获胜 · #${record.seed}`;
    const date = new Date(savedAt).toLocaleString();
    return { record, description, date, scenarioLabel: sea.replace(' · ', '') };
  });
}

export function ReplayModal(props: {
  ready: boolean;
  onOpen: (json: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = createSignal('');
  const rows = createMemo(() => buildReplayRows());
  const visible = createMemo(() =>
    rows().filter(({ description, date }) =>
      `${description} ${date}`.toLowerCase().includes(query().trim().toLowerCase()),
    ),
  );

  return (
    <Modal title={t('对局回放与复盘', 'Match Replays')} wide onClose={props.onClose}>
      <Show when={!EMBEDDED}>
        <div class="replay-import-bar">
          <div class="replay-import-copy">
            <b>{t('导入本地回放文件', 'Import Replay File')}</b>
            <span class="muted small">
              {t('支持加载下载保存的 .json 完整录像与复盘文件', 'Load a downloaded .json match replay file')}
            </span>
          </div>
          <label class="replay-upload-btn" classList={{ disabled: !props.ready }}>
            <input
              type="file"
              accept=".json,application/json"
              disabled={!props.ready}
              onChange={async (e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = '';
                if (file) {
                  const text = await file.text();
                  props.onClose();
                  props.onOpen(text);
                }
              }}
            />
            {t('选择文件…', 'Choose File…')}
          </label>
        </div>
      </Show>

      <div class="replay-history-section">
        <div class="row" style={{ 'justify-content': 'space-between', 'align-items': 'center' }}>
          <h4>
            {t('本机自动保存回放', 'Saved Local Replays')}
            <Show when={rows().length > 0}>
              <span class="muted small" style={{ 'margin-left': '6px', 'font-weight': 400 }}>
                ({rows().length})
              </span>
            </Show>
          </h4>
        </div>

        <Show
          when={rows().length > 0}
          fallback={
            <div class="replay-empty-state">
              <p class="muted small">{t('还没有已结束的本机对局。', 'No finished local matches yet.')}</p>
              <p class="muted small">
                {t('完成任意单机对局后会自动保存在此，随时回顾关键回合。', 'Finished solo matches are automatically saved here.')}
              </p>
            </div>
          }
        >
          <input
            type="search"
            class="replay-search-input"
            aria-label="搜索回放"
            placeholder={t('搜索人数、赢家、剧本、种子或日期…', 'Search players, winner, scenario, seed, or date…')}
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
          />
          <ul class="replay-history-list">
            <For
              each={visible()}
              fallback={<li class="replay-empty-item muted small">{t('没有匹配的回放', 'No matching replays')}</li>}
            >
              {({ record, description, date }) => (
                <li class="replay-history-item">
                  <div class="replay-history-meta">
                    <span class="replay-history-title">{description}</span>
                    <span class="muted small">{date}</span>
                  </div>
                  <button
                    class="primary small"
                    disabled={!props.ready}
                    onClick={() => {
                      props.onClose();
                      props.onOpen(JSON.stringify(record));
                    }}
                  >
                    {t('打开本机回放', 'Watch')}
                  </button>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </div>

      <footer>
        <button type="button" onClick={props.onClose}>
          {t('关闭', 'Close')}
        </button>
      </footer>
    </Modal>
  );
}

export function ReplayHistory(props: { ready: boolean; onOpen: (json: string) => void }) {
  const [query, setQuery] = createSignal('');
  const rows = buildReplayRows();
  const visible = createMemo(() =>
    rows.filter(({ description, date }) =>
      `${description} ${date}`.toLowerCase().includes(query().trim().toLowerCase()),
    ),
  );
  return (
    <details class="replay-details">
      <summary>本机回放</summary>
      <Show when={rows.length > 0} fallback={<p class="muted small">还没有已结束的本机对局。</p>}>
        <input
          type="search"
          aria-label="搜索回放"
          placeholder="人数、赢家、种子或日期"
          value={query()}
          onInput={(e) => setQuery(e.currentTarget.value)}
        />
        <ul class="replay-history-list">
          <For each={visible()} fallback={<li class="replay-empty-item muted small">没有匹配的回放</li>}>
            {({ record, description, date }) => (
              <li class="replay-history-item">
                <span>
                  {description} · {date}{' '}
                </span>
                <button disabled={!props.ready} onClick={() => props.onOpen(JSON.stringify(record))}>
                  打开本机回放
                </button>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </details>
  );
}
