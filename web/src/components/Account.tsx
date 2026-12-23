import { createEffect, createSignal, Show } from 'solid-js';
import { errorText } from '../game/text';
import { t } from '../i18n';
import {
  account,
  accountsEnabled,
  changePassword,
  checkNewPassword,
  checkRegistration,
  login,
  logout,
  logoutEverywhere,
  register,
} from '../net/account';
import { myProfile, refreshMyProfile } from '../net/ranking';
import { TierBadge } from './Ranking';

/** Login / registration form, or the signed-in account with a logout button. */
export function AccountPanel() {
  return (
    <Show when={accountsEnabled()}>
      <Show when={account()} fallback={<SignIn />}>
        {(a) => <SignedIn username={a().username} />}
      </Show>
    </Show>
  );
}

function SignedIn(props: { username: string }) {
  const [error, setError] = createSignal<string | null>(null);
  const [changing, setChanging] = createSignal(false);
  const [changed, setChanged] = createSignal(false);
  createEffect(() => {
    if (props.username) void refreshMyProfile();
  });
  return (
    <div class="account-bar">
      <span class="grow">
        {t('已登录', 'Signed in as')} <b class="account-name">{props.username}</b>
        <Verified />
        <Show when={myProfile()}>{(p) => <TierBadge tier={p().tier} rating={p().rating} />}</Show>
      </span>
      <button class="small" onClick={() => void logout()}>
        {t('退出登录', 'Sign Out')}
      </button>
      <button
        class="small ghost"
        aria-expanded={changing()}
        onClick={() => {
          setChanging(!changing());
          setChanged(false);
        }}
      >
        {t('修改密码', 'Change Password')}
      </button>
      <button
        class="small ghost"
        title={t('让所有设备上的登录都失效', 'Revoke sessions on all devices')}
        onClick={async () => setError(await logoutEverywhere())}
      >
        {t('退出所有设备', 'Sign Out All')}
      </button>
      <Show when={error()}>
        <p class="form-error">{errorText(error()!)}</p>
      </Show>
      <Show when={changing()}>
        <ChangePassword
          username={props.username}
          onDone={() => {
            setChanging(false);
            setChanged(true);
          }}
        />
      </Show>
      <Show when={changed()}>
        <p class="form-done" role="status">
          {t('密码已修改，其他设备都已退出登录。', 'Password changed. All other devices have been signed out.')}
        </p>
      </Show>
    </div>
  );
}

function ChangePassword(props: { username: string; onDone: () => void }) {
  const [current, setCurrent] = createSignal('');
  const [next, setNext] = createSignal('');
  const [again, setAgain] = createSignal('');
  const [error, setError] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);

  const submit = async (e: Event) => {
    e.preventDefault();
    if (busy()) return;
    const local = !current() ? 'WrongPassword' : (checkNewPassword(next()) ?? (next() === again() ? null : 'PasswordMismatch'));
    if (local) {
      setError(local);
      return;
    }
    setBusy(true);
    setError(null);
    const err = await changePassword(current(), next());
    setBusy(false);
    if (err) setError(err);
    else props.onDone();
  };

  const field = (name: string, label: string, autocomplete: string, value: () => string, set: (v: string) => void) => (
    <input
      name={name}
      type="password"
      value={value()}
      autocomplete={autocomplete}
      placeholder={label}
      aria-label={label}
      onInput={(e) => set(e.currentTarget.value)}
    />
  );

  return (
    <form class="account-form" onSubmit={submit}>
      {/* Tells password managers which login to update. */}
      <input type="text" name="username" autocomplete="username" value={props.username} hidden readOnly />
      {field('current-password', t('当前密码', 'Current password'), 'current-password', current, setCurrent)}
      {field('new-password', t('新密码（至少 12 个字符）', 'New password (min 12 chars)'), 'new-password', next, setNext)}
      {field('new-password-again', t('再输入一次新密码', 'New password again'), 'new-password', again, setAgain)}
      <Show when={error()}>
        <p class="form-error" role="alert">
          {errorText(error()!)}
        </p>
      </Show>
      <button class="primary" type="submit" disabled={busy()}>
        {busy() ? t('请稍候…', 'Working…') : t('保存新密码', 'Save New Password')}
      </button>
    </form>
  );
}

function SignIn() {
  const [mode, setMode] = createSignal<'login' | 'register'>('login');
  const [username, setUsername] = createSignal('');
  const [password, setPassword] = createSignal('');
  const [error, setError] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);

  const submit = async (e: Event) => {
    e.preventDefault();
    if (busy()) return;
    const registering = mode() === 'register';
    const local = registering ? checkRegistration(username(), password()) : username().trim() && password() ? null : 'MissingCredentials';
    if (local) {
      setError(local);
      return;
    }
    setBusy(true);
    setError(null);
    const err = await (registering ? register : login)(username(), password());
    setBusy(false);
    if (err) setError(err);
    else setPassword('');
  };

  return (
    <details class="account">
      <summary>{t('登录 / 注册账号（可选）', 'Sign In / Register (Optional)')}</summary>
      <form class="account-form" onSubmit={submit}>
        <p class="muted small">
          {t(
            '登录后用户名就是你的昵称，在任何设备打开邀请链接都能回到自己的座位。不登录也能直接玩。',
            'Sign in to bind your username and reclaim your seat across devices. Guest play works without signing in.',
          )}
        </p>
        <div class="seg small">
          <button type="button" classList={{ on: mode() === 'login' }} onClick={() => (setMode('login'), setError(null))}>
            {t('登录', 'Sign In')}
          </button>
          <button type="button" classList={{ on: mode() === 'register' }} onClick={() => (setMode('register'), setError(null))}>
            {t('注册', 'Register')}
          </button>
        </div>
        <input
          name="username"
          value={username()}
          maxLength={32}
          autocomplete="username"
          autocapitalize="off"
          spellcheck={false}
          placeholder={t('用户名', 'Username')}
          aria-label={t('用户名', 'Username')}
          onInput={(e) => setUsername(e.currentTarget.value)}
        />
        <input
          name="password"
          type="password"
          value={password()}
          autocomplete={mode() === 'login' ? 'current-password' : 'new-password'}
          placeholder={mode() === 'login' ? t('密码', 'Password') : t('密码（至少 12 个字符）', 'Password (min 12 chars)')}
          aria-label={t('密码', 'Password')}
          onInput={(e) => setPassword(e.currentTarget.value)}
        />
        <Show when={mode() === 'register'}>
          <p class="muted small">
            {t('用户名只能用字母、数字、_ 和 -（不区分大小写），最长 32 位。', 'Letters, digits, _ and - only (case-insensitive, max 32 chars).')}
          </p>
        </Show>
        <Show when={mode() === 'login'}>
          <p class="muted small">
            {t('忘记密码时，请联系开服的人重置。', 'Forgot your password? Ask whoever runs this server to reset it.')}
          </p>
        </Show>
        <Show when={error()}>
          <p class="form-error" role="alert">
            {errorText(error()!)}
          </p>
        </Show>
        <button class="primary" type="submit" disabled={busy()}>
          {busy() ? t('请稍候…', 'Working…') : mode() === 'login' ? t('登录', 'Sign In') : t('注册并登录', 'Register & Sign In')}
        </button>
      </form>
    </details>
  );
}

/** Mark for players signed in with an account. */
export function Verified() {
  return (
    <span class="verified" title={t('已登录账号', 'Verified account')} aria-label={t('已登录账号', 'Verified account')}>
      ✓
    </span>
  );
}
