import { test } from 'node:test';
import assert from 'node:assert/strict';

// タイトル画面の「シェア」ボタン（紹介のシェア）のテスト。
// 対象のモジュールは、テストの中で読み込む（まだない関数があっても、ほかのテストは動くように）

// ---------------------------------------------------------------- 共通

async function loadData() {
  const { SHARE } = await import('../src/data/params.js');
  const { SHARE_TEXT, NAME_TEXT, COAT_LABELS } = await import('../src/data/texts.js');
  return { SHARE, SHARE_TEXT, NAME_TEXT, COAT_LABELS };
}

async function loadCard() {
  const mod = await import('../src/game/shareCard.js');
  assert.equal(typeof mod.invitePost, 'function', 'shareCard.js に invitePost がない');
  return mod;
}

async function loadInvite() {
  const mod = await import('../src/ui/sharePanel.js');
  assert.equal(typeof mod.createInviteShare, 'function', 'sharePanel.js に createInviteShare がない');
  return mod;
}

// 決めた紹介文と、コピーしたときの知らせ
const INVITE = '野良猫が膝に乗ってくれるまで、7日間。ネコのサインを読みとって、ネコと和解せよ。';
const INVITE_COPIED = '紹介文をコピーしました';
const URL_SAMPLE = 'https://example.com/neko/';

// Promise の続き（then・await）が終わるまで待つ
const settle = () => new Promise((r) => setImmediate(r));
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  promise.catch(() => {});
  return { promise, resolve, reject };
}
// 共有・コピーの失敗のしかた
const named = (name) => Object.assign(new Error(name), { name });
const abort = () => Promise.reject(named('AbortError'));
const denied = () => Promise.reject(named('NotAllowedError'));
const thrown = () => { throw new TypeError('その場の例外'); };

// ---------------------------------------------------------------- 1. invitePost（高）

test('1 invitePost：SHARE_TEXT.invite は決めた文のまま', async () => {
  const { SHARE_TEXT } = await loadData();
  assert.equal(SHARE_TEXT.invite, INVITE);
});

test('1 invitePost：引数なしなら、紹介文・タグ（空白でつなぐ）・SHARE.url の順の3行', async () => {
  const { invitePost } = await loadCard();
  const { SHARE, SHARE_TEXT } = await loadData();
  assert.equal(typeof SHARE.url, 'string');
  assert.notEqual(SHARE.url, '', '前提：SHARE.url が空でない');
  const post = invitePost();
  assert.equal(post, `${INVITE}\n${SHARE_TEXT.tags.join(' ')}\n${SHARE.url}`);
  assert.deepEqual(post.split('\n'), [INVITE, '#ネコと和解せよ #ネコ和解ゲーム', SHARE.url]);
});

test('1 invitePost：url を渡すと3行目がその url、空文字なら2行（末尾に改行なし）', async () => {
  const { invitePost } = await loadCard();
  const { SHARE_TEXT } = await loadData();
  const tags = SHARE_TEXT.tags.join(' ');
  assert.equal(invitePost(URL_SAMPLE), `${INVITE}\n${tags}\n${URL_SAMPLE}`);
  const without = invitePost('');
  assert.equal(without, `${INVITE}\n${tags}`);
  assert.equal(without.split('\n').length, 2);
  assert.ok(!without.endsWith('\n'), '末尾に改行がある');
});

test('1 invitePost：どの引数でも、猫の名前（NAME_TEXT.byCoat の候補）と毛色の名前（COAT_LABELS）が入らない', async () => {
  const { invitePost } = await loadCard();
  const { NAME_TEXT, COAT_LABELS } = await loadData();
  const names = Object.values(NAME_TEXT.byCoat).flat();
  const coats = Object.values(COAT_LABELS);
  assert.ok(names.length > 0 && coats.length === 6, '前提：名前の候補と毛色の名前がある');
  for (const [label, post] of [['引数なし', invitePost()], ['url あり', invitePost(URL_SAMPLE)], ['url 空', invitePost('')]]) {
    for (const name of names) assert.ok(!post.includes(name), `${label}: 猫の名前「${name}」が入っている: ${post}`);
    for (const coat of coats) assert.ok(!post.includes(coat), `${label}: 毛色の名前「${coat}」が入っている: ${post}`);
  }
});

// ---------------------------------------------------------------- タイトル画面（偽 DOM。tests/reroll.test.js と同じ作り）

// 何を呼んでも何もしない、偽の Canvas の描画コンテキスト
function nullContext() {
  return new Proxy({}, {
    get(target, key) {
      if (key in target) return target[key];
      return () => {};
    },
    set(target, key, value) {
      target[key] = value;
      return true;
    },
  });
}

// 簡単なセレクタ（'.a'・'button'・'button.a'・'.a.b'、カンマ区切り）に合うか
function matches(node, selector) {
  return selector.split(',').map((s) => s.trim()).filter(Boolean).some((sel) => {
    const m = sel.match(/^([a-zA-Z][\w-]*)?((?:\.[\w-]+)*)$/);
    if (!m) return false;
    const [, tag, classPart] = m;
    if (tag && node.tagName !== tag.toUpperCase()) return false;
    const classes = String(node.className ?? '').split(/\s+/);
    return classPart.split('.').filter(Boolean).every((c) => classes.includes(c));
  });
}

// 子要素・クラス名・文字・イベントを持つ、最小の偽 DOM 要素。イベントは親へ伝わる（stopPropagation で止まる）
function fakeElement(tag = 'div') {
  const listeners = [];
  let text = '';
  const node = {
    tagName: String(tag).toUpperCase(),
    className: '',
    type: '',
    hidden: false,
    parent: null,
    children: [],
    attributes: {},
    style: { setProperty() {}, removeProperty() {} },
    dataset: {},
    width: 0,
    height: 0,
    classList: {
      add: (...c) => { node.className = [...new Set([...node.className.split(/\s+/).filter(Boolean), ...c])].join(' '); },
      remove: (...c) => { node.className = node.className.split(/\s+/).filter((x) => x && !c.includes(x)).join(' '); },
      toggle: (c, on) => {
        const has = node.className.split(/\s+/).includes(c);
        if (on ?? !has) node.classList.add(c);
        else node.classList.remove(c);
      },
      contains: (c) => node.className.split(/\s+/).includes(c),
    },
    getContext: () => nullContext(),
    setAttribute(k, v) { node.attributes[k] = String(v); },
    getAttribute(k) { return node.attributes[k] ?? null; },
    removeAttribute(k) { delete node.attributes[k]; },
    append(...nodes) { node.children.push(...adopt(nodes)); },
    appendChild(n) { node.append(n); return n; },
    prepend(...nodes) { node.children.unshift(...adopt(nodes)); },
    replaceChildren(...nodes) { node.children = adopt(nodes); },
    remove() {
      if (node.parent) node.parent.children = node.parent.children.filter((c) => c !== node);
      node.parent = null;
    },
    closest(selector) {
      for (let cur = node; cur; cur = cur.parent) if (matches(cur, selector)) return cur;
      return null;
    },
    // 子孫から探す。なければ（innerHTML で作ったはずの要素）どこにもつながっていない要素を返す
    querySelector(selector) {
      return findAll(node, (n) => n !== node && matches(n, selector))[0] ?? fakeElement('div');
    },
    querySelectorAll(selector) {
      return findAll(node, (n) => n !== node && matches(n, selector));
    },
    addEventListener(type, fn, opts) { listeners.push({ type, fn, once: typeof opts === 'object' && !!opts?.once }); },
    removeEventListener(type, fn) {
      const i = listeners.findIndex((l) => l.type === type && l.fn === fn);
      if (i >= 0) listeners.splice(i, 1);
    },
    focus() {},
    blur() {},
    // テスト用：イベントを起こす（親へ伝わる）
    fire(type) {
      let stopped = false;
      const event = {
        type,
        target: node,
        currentTarget: node,
        pointerId: 1,
        isPrimary: true,
        button: 0,
        detail: 1,
        clientX: 180,
        clientY: 320,
        preventDefault() {},
        stopPropagation() { stopped = true; },
        stopImmediatePropagation() { stopped = true; },
      };
      for (let cur = node; cur && !stopped; cur = cur.parent) cur.dispatch(event);
    },
    dispatch(event) {
      event.currentTarget = node;
      for (const l of [...listeners]) {
        if (l.type !== event.type) continue;
        if (l.once) listeners.splice(listeners.indexOf(l), 1);
        l.fn.call(node, event);
      }
      if (typeof node[`on${event.type}`] === 'function') node[`on${event.type}`](event);
    },
  };
  function adopt(nodes) {
    for (const n of nodes) {
      if (n && typeof n === 'object') {
        if (n.parent && n.parent !== node) n.parent.children = n.parent.children.filter((c) => c !== n);
        n.parent = node;
      }
    }
    return nodes;
  }
  Object.defineProperty(node, 'parentElement', { get: () => node.parent });
  Object.defineProperty(node, 'textContent', {
    get: () => text,
    set: (v) => { text = String(v ?? ''); node.children = []; },
  });
  Object.defineProperty(node, 'innerHTML', {
    get: () => '',
    set: () => { node.children = []; text = ''; },
  });
  return node;
}

// globalThis の値をテストの間だけ差し替え、終わったら元に戻す
function withGlobals(values, fn) {
  const saved = Object.keys(values).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  for (const [k, v] of Object.entries(values)) {
    Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true, enumerable: true });
  }
  try {
    return fn();
  } finally {
    for (const [k, desc] of saved) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete globalThis[k];
    }
  }
}

function findAll(node, pred, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (pred(node)) out.push(node);
  for (const c of node.children ?? []) findAll(c, pred, out);
  return out;
}
// 要素の文章（textContent と子の文字列）を、canvas を除いてつなげる
function textOf(node) {
  if (typeof node === 'string') return node;
  if (!node || node.tagName === 'CANVAS') return '';
  return [node.textContent ?? '', ...(node.children ?? []).map(textOf)].join('');
}
const byClass = (root, cls) => findAll(root, (n) => n !== root && String(n.className ?? '').split(/\s+/).includes(cls));

// タイトル画面を作り、呼ばれた回数と、画面の要素を返す。操作は run の中で行う（document を差し替えている間）
async function setupTitle(run) {
  const { createTitleScene } = await import('../src/scenes/titleScene.js');
  return withGlobals({ document: { createElement: (tag) => fakeElement(tag), createTextNode: (s) => String(s) } }, () => {
    const root = fakeElement('div');
    const screenEl = fakeElement('div');
    root.append(screenEl);
    const calls = { start: 0, notebook: 0, reroll: 0, share: 0 };
    createTitleScene({
      screenEl,
      onStart: () => { calls.start += 1; },
      onNotebook: () => { calls.notebook += 1; },
      onReroll: () => { calls.reroll += 1; },
      onShare: () => { calls.share += 1; },
    });
    const one = (cls) => {
      const list = byClass(screenEl, cls);
      assert.equal(list.length, 1, `class ${cls} の要素が1つでない（${list.length}個）`);
      return list[0];
    };
    return run({ screenEl, calls, one });
  });
}

// ---------------------------------------------------------------- 2. タイトルの「シェア」ボタン（高）

test('2 タイトルに class title-share のボタン（type button）が1つあり、文言は SHARE_TEXT.open（＝「シェア」）', async () => {
  const { SHARE_TEXT } = await loadData();
  assert.equal(SHARE_TEXT.open, 'シェア', 'SHARE_TEXT.open が「シェア」でない');
  await setupTitle(({ screenEl, one }) => {
    const title = one('title-screen');
    const buttons = byClass(title, 'title-share');
    assert.equal(buttons.length, 1, `タイトルの中に class title-share の要素が1つでない（${buttons.length}個）`);
    assert.equal(byClass(screenEl, 'title-share').length, 1, '画面全体で class title-share の要素が1つでない');
    const button = buttons[0];
    assert.equal(button.tagName, 'BUTTON', 'ボタン（button 要素）でない');
    assert.equal(button.type, 'button', 'type が button でない');
    assert.equal(textOf(button).trim(), 'シェア', `ボタンの文字: ${textOf(button)}`);
  });
});

test('2 「シェア」を3回押すと onShare が1回ずつ呼ばれ、そのボタンでの pointerdown では onStart が呼ばれず、画面も空にならない', async () => {
  await setupTitle(({ screenEl, calls, one }) => {
    const title = one('title-screen');
    for (let i = 1; i <= 3; i++) {
      const button = one('title-share');
      // 指で押すと pointerdown → click の順に届く
      button.fire('pointerdown');
      assert.equal(calls.start, 0, `${i}回目: ボタンの pointerdown で onStart が呼ばれた`);
      assert.equal(calls.share, i - 1, `${i}回目: click の前に onShare が呼ばれた`);
      button.fire('click');
      assert.equal(calls.share, i, `${i}回目: click で onShare が1回呼ばれない（${calls.share}回）`);
      assert.equal(calls.start, 0, `${i}回目: onStart が呼ばれた`);
      assert.deepEqual(screenEl.children, [title], `${i}回目: 画面からタイトルが消えた`);
      assert.equal(byClass(screenEl, 'title-share').length, 1, `${i}回目: ボタンが消えた`);
    }
    assert.equal(calls.share, 3);
    assert.equal(calls.start, 0);
    assert.equal(calls.notebook, 0, 'ねこ手帳が開いた');
    assert.equal(calls.reroll, 0, '「ちがう子にする」が呼ばれた');
  });
});

test('2 「シェア」を押したあとでも、タイトルのほかの場所での pointerdown で onStart が1回呼ばれる', async () => {
  await setupTitle(({ calls, one }) => {
    const button = one('title-share');
    button.fire('pointerdown');
    button.fire('click');
    assert.equal(calls.share, 1, '前提：onShare が1回呼ばれている');
    assert.equal(calls.start, 0, '前提：まだはじまっていない');
    one('title-screen').fire('pointerdown');
    assert.equal(calls.start, 1, `ほかの場所の pointerdown で onStart が1回呼ばれない（${calls.start}回）`);
    assert.equal(calls.share, 1, 'はじめるときに onShare が呼ばれた');
  });
});

// ---------------------------------------------------------------- createInviteShare を動かす道具

const POST = '紹介文の一行目。\n#紹介文のタグ\nhttps://example.com/neko/';

// 外に出る動き（呼んだ順に calls に残す）と、使えるかを調べるだけのもの（asked に残す）。引数はそのまま残す
const ACTIONS = ['openUrl', 'copy', 'shareText'];
const QUERIES = ['device', 'canShareText'];

function recordActions(impl) {
  const calls = [];
  const asked = [];
  const actions = {};
  for (const name of [...ACTIONS, ...QUERIES]) {
    if (!impl[name]) continue;
    actions[name] = (...args) => {
      (QUERIES.includes(name) ? asked : calls).push([name, ...args]);
      return impl[name](...args);
    };
  }
  return { actions, calls, asked };
}

// すべて使える端末。overrides で動きを差し替える
const full = (device, overrides = {}) => ({
  device: () => device,
  canShareText: () => true,
  shareText: () => Promise.resolve(),
  openUrl: () => true,
  copy: () => Promise.resolve(),
  ...overrides,
});
const PHONES = ['ios', 'android'];
const DEVICES = ['ios', 'android', 'pc'];

// 偽の時計（秒）。clock.t を書き換えて進める
async function withInvite(impl, run) {
  const { createInviteShare } = await loadInvite();
  const { xPostUrl } = await import('../src/game/shareCard.js');
  const data = await loadData();
  const clock = { t: 100 };
  const { actions, calls, asked } = recordActions(impl);
  const invite = createInviteShare({ actions, now: () => clock.t });
  await run({ invite, calls, asked, clock, X: ['openUrl', xPostUrl(POST)], ...data });
}

// ---------------------------------------------------------------- 3. 作っただけでは何も呼ばない（高）

for (const device of DEVICES) {
  test(`3 ${device}：createInviteShare を作っただけでは、actions のどの関数（調べるだけのものも）も呼ばれない`, async () => {
    await withInvite(full(device), async ({ calls, asked }) => {
      await settle();
      assert.deepEqual(calls, []);
      assert.deepEqual(asked, []);
    });
  });
}

// ---------------------------------------------------------------- 4. スマホは共有メニューに文を渡す（高）

for (const device of PHONES) {
  test(`4 ${device}：共有メニューが使えるとき、shareText を1回だけ { text: post }（ほかのキーなし）で呼び、成功なら null。X・コピーはしない`, async () => {
    await withInvite(full(device), async ({ invite, calls }) => {
      const result = await invite.share(POST);
      await settle();
      assert.equal(result, null);
      assert.equal(calls.length, 1, `呼ばれたもの: ${JSON.stringify(calls)}`);
      const [name, arg, ...rest] = calls[0];
      assert.equal(name, 'shareText');
      assert.deepEqual(rest, [], 'shareText に引数が2つ以上渡っている');
      assert.deepEqual(Object.keys(arg), ['text'], `text 以外のキーがある: ${Object.keys(arg).join(', ')}`);
      assert.equal(arg.text, POST);
    });
  });
}

// ---------------------------------------------------------------- 5. 共有メニューをやめたとき（中）

for (const device of PHONES) {
  test(`5 ${device}：shareText が AbortError で拒否（やめた）なら null で、openUrl も copy も呼ばれない`, async () => {
    await withInvite(full(device, { shareText: abort }), async ({ invite, calls }) => {
      const result = await invite.share(POST);
      await settle();
      assert.equal(result, null);
      assert.deepEqual(calls, [['shareText', { text: POST }]]);
    });
  });
}

// ---------------------------------------------------------------- 6. Xへ（高）

for (const device of PHONES) {
  test(`6 ${device}：shareText が AbortError 以外で拒否なら、xPostUrl(post) で openUrl を1回呼び、開けたら null。copy は呼ばれない`, async () => {
    await withInvite(full(device, { shareText: denied }), async ({ invite, calls, X }) => {
      const result = await invite.share(POST);
      await settle();
      assert.equal(result, null);
      assert.deepEqual(calls, [['shareText', { text: POST }], X]);
    });
  });

  test(`6 ${device}：canShareText が false なら、shareText は呼ばず、xPostUrl(post) で openUrl を1回呼び、開けたら null`, async () => {
    await withInvite(full(device, { canShareText: () => false }), async ({ invite, calls, X }) => {
      const result = await invite.share(POST);
      await settle();
      assert.equal(result, null);
      assert.deepEqual(calls, [X]);
    });
  });

  test(`6 ${device}：canShareText が例外なら、shareText は呼ばず、xPostUrl(post) で openUrl を1回呼び、開けたら null`, async () => {
    await withInvite(full(device, { canShareText: thrown }), async ({ invite, calls, X }) => {
      const result = await invite.share(POST);
      await settle();
      assert.equal(result, null);
      assert.deepEqual(calls, [X]);
    });
  });
}

test('6 pc：canShareText が true でも shareText は呼ばず、xPostUrl(post) で openUrl を1回呼び、開けたら null。copy は呼ばれない', async () => {
  await withInvite(full('pc'), async ({ invite, calls, X }) => {
    const result = await invite.share(POST);
    await settle();
    assert.equal(result, null);
    assert.deepEqual(calls, [X]);
  });
});

test('6 device が例外：PC と同じく、shareText は呼ばず、xPostUrl(post) で openUrl を1回呼び、開けたら null', async () => {
  await withInvite(full('pc', { device: thrown }), async ({ invite, calls, X }) => {
    const result = await invite.share(POST);
    await settle();
    assert.equal(result, null);
    assert.deepEqual(calls, [X]);
  });
});

// ---------------------------------------------------------------- 7. Xが開けないときはコピー（中）

test('7 openUrl が false なら copy(post) を呼び、成功なら SHARE_TEXT.inviteCopied（＝「紹介文をコピーしました」）', async () => {
  await withInvite(full('pc', { openUrl: () => false }), async ({ invite, calls, X, SHARE_TEXT }) => {
    assert.equal(SHARE_TEXT.inviteCopied, INVITE_COPIED, 'SHARE_TEXT.inviteCopied が決めた文でない');
    const result = await invite.share(POST);
    await settle();
    assert.equal(result, INVITE_COPIED);
    assert.deepEqual(calls, [X, ['copy', POST]]);
  });
});

test('7 openUrl が false で copy が拒否なら、SHARE_TEXT.copyFailed（＝「コピーできませんでした」）', async () => {
  const copy = () => Promise.reject(named('NotAllowedError'));
  await withInvite(full('pc', { openUrl: () => false, copy }), async ({ invite, calls, X, SHARE_TEXT }) => {
    assert.equal(SHARE_TEXT.copyFailed, 'コピーできませんでした');
    const result = await invite.share(POST);
    await settle();
    assert.equal(result, 'コピーできませんでした');
    assert.deepEqual(calls, [X, ['copy', POST]]);
  });
});

// ---------------------------------------------------------------- 8. 共有メニューが終わらない間の連打（中）

for (const device of PHONES) {
  test(`8 ${device}：共有メニューが終わらない間、sheetWaitSec 未満でまた押すと何も呼ばず null。sheetWaitSec たってから押すと shareText は呼ばずXを開く`, async () => {
    const sheet = deferred();
    await withInvite(full(device, { shareText: () => sheet.promise }), async ({ invite, calls, clock, X, SHARE }) => {
      assert.equal(typeof SHARE.sheetWaitSec, 'number');
      assert.ok(SHARE.sheetWaitSec > 0, '前提：sheetWaitSec が正の数');
      const start = clock.t;
      // 1回目：共有メニューが開いたまま終わらない
      invite.share(POST);
      await settle();
      assert.deepEqual(calls, [['shareText', { text: POST }]]);

      // sheetWaitSec の少し前：何も呼ばない
      clock.t = start + SHARE.sheetWaitSec - 0.01;
      assert.equal(await invite.share(POST), null);
      await settle();
      assert.deepEqual(calls, [['shareText', { text: POST }]], '待っている間に何かが呼ばれた');

      // sheetWaitSec ちょうど：Xへ
      clock.t = start + SHARE.sheetWaitSec;
      assert.equal(await invite.share(POST), null);
      await settle();
      assert.deepEqual(calls, [['shareText', { text: POST }], X], 'sheetWaitSec たってから押しても、Xが1回開かない（または shareText をまた呼んだ）');
    });
  });

  test(`8 ${device}：前の共有メニューが終わった（resolve した）あとに押すと、また shareText を1回呼ぶ`, async () => {
    const sheet = deferred();
    let n = 0;
    const shareText = () => {
      n += 1;
      return n === 1 ? sheet.promise : Promise.resolve();
    };
    await withInvite(full(device, { shareText }), async ({ invite, calls }) => {
      const first = invite.share(POST);
      await settle();
      sheet.resolve();
      assert.equal(await first, null);
      await settle();
      // 時計は進めない（sheetWaitSec 未満でも、終わっていればまた共有メニューを使う）
      assert.equal(await invite.share(POST), null);
      await settle();
      assert.deepEqual(calls, [['shareText', { text: POST }], ['shareText', { text: POST }]]);
    });
  });
}

// ---------------------------------------------------------------- 9. 結合：ゲーム全体で「シェア」を押す（中）

// 生成した game.js と同じもの（bundle()）を、偽の画面で起動する（tests/reroll.test.js の bootGame と同じ作り。
// navigator と window.open を差し替えられるようにし、#toast などの要素も取り出せるようにした）
async function bootGame({ navigator = {}, open = () => null } = {}) {
  const { bundle } = await import('../tools/build.js');
  const { emptyRecords } = await import('../src/game/records.js');
  const { RECORDS_KEY } = await import('../src/ui/recordStore.js');
  const noop = () => {};
  const ctx2d = new Proxy({}, {
    get: (o, k) => (k in o ? o[k] : k === 'measureText' ? () => ({ width: 0 }) : k === 'getImageData' ? () => ({ data: [] }) : () => ctx2d),
  });
  const byId = {};
  function el(tag) {
    const listeners = [];
    const found = {};
    const node = {
      tag, tagName: String(tag).toUpperCase(), className: '', textContent: '', value: '', hidden: false, children: [], parentElement: null, dataset: {},
      style: { setProperty: noop, removeProperty: noop },
      classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
      width: 360, height: 640, clientWidth: 360, clientHeight: 640, offsetWidth: 100, scrollWidth: 100,
      getContext: () => ctx2d,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 360, height: 640 }),
      setAttribute: noop, removeAttribute: noop, focus: noop, blur: noop, animate: () => ({ cancel: noop }), removeEventListener: (type, fn) => {
        const i = listeners.findIndex((l) => l.type === type && l.fn === fn);
        if (i >= 0) listeners.splice(i, 1);
      },
      addEventListener: (type, fn) => listeners.push({ type, fn }),
      append(...nodes) {
        for (const n of nodes) {
          if (typeof n === 'object') n.parentElement = node;
          node.children.push(n);
        }
      },
      replaceChildren(...nodes) {
        node.children = [];
        node.append(...nodes);
      },
      remove() {
        const up = node.parentElement;
        if (up) up.children = up.children.filter((c) => c !== node);
      },
      // innerHTML で作る要素は、聞かれたときに作る
      querySelector: (sel) => (found[sel] ??= el(sel)),
      querySelectorAll: () => [],
      closest(selector) {
        for (let cur = node; cur; cur = cur.parentElement) if (matches(cur, selector)) return cur;
        return null;
      },
      fire(type) {
        let stopped = false;
        const e = { type, target: node, detail: 1, preventDefault: noop, stopPropagation() { stopped = true; }, stopImmediatePropagation() { stopped = true; } };
        for (let cur = node; cur && !stopped; cur = cur.parentElement) cur.emit?.(e);
      },
      emit(e) {
        for (const l of [...listeners]) if (l.type === e.type) l.fn(e);
      },
    };
    return node;
  }
  const root = el('div');
  const get = (id) => {
    if (!byId[id]) root.append((byId[id] = el(id)));
    return byId[id];
  };
  const store = { [RECORDS_KEY]: JSON.stringify({ ...emptyRecords(), metCount: 1 }) };
  let queue = [];
  const win = { addEventListener: noop, devicePixelRatio: 1, innerWidth: 400, open };
  const { default: vm } = await import('node:vm');
  vm.runInNewContext(bundle(), {
    window: win, console, URLSearchParams, performance: { now: () => 0 }, location: { search: '' }, navigator,
    document: { getElementById: get, createElement: el, addEventListener: noop, hidden: false, body: root },
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    Option: function Option(text, value) { return Object.assign(el('option'), { textContent: text, value }); },
    Path2D: function Path2D() { return ctx2d; },
    requestAnimationFrame: (fn) => queue.push(fn), setTimeout: noop, clearTimeout: noop,
  });
  let now = 0;
  const screen = get('screen');
  const one = (cls) => {
    const list = byClass(screen, cls);
    assert.equal(list.length, 1, `class ${cls} の要素が1つでない（${list.length}個）`);
    return list[0];
  };
  return {
    get,
    has: (cls) => byClass(screen, cls).length > 0,
    one,
    press(cls, type) {
      one(cls).fire(type);
    },
    // sec 秒、1フレーム 50ms で進める
    advance(sec) {
      for (let t = 0; t < sec; t += 0.05) {
        now += 50;
        const fns = queue;
        queue = [];
        for (const fn of fns) fn(now);
      }
    },
  };
}

test('9 結合：共有メニューもXも使えない PC で、タイトルの「シェア」を押すと、ゲームは始まらず、クリップボードに invitePost() の文が書かれ、トーストに SHARE_TEXT.inviteCopied が出る', async () => {
  const { invitePost } = await loadCard();
  const { SHARE_TEXT } = await loadData();
  const written = [];
  const navigator = {
    clipboard: {
      writeText(text) {
        written.push(text);
        return Promise.resolve();
      },
    },
  };
  const g = await bootGame({ navigator, open: () => null });
  assert.ok(g.has('title-screen'), '前提：タイトルで始まる');

  // 指で押すと pointerdown → click の順に届く
  g.press('title-share', 'pointerdown');
  g.press('title-share', 'click');
  for (let i = 0; i < 5; i++) await settle();
  g.advance(0.2);

  assert.ok(g.has('title-screen'), '「シェア」を押したらタイトルから離れた');
  assert.ok(!g.has('story'), '「シェア」を押したらイントロが始まった');
  assert.deepEqual(written, [invitePost()], `クリップボードに書かれた文: ${JSON.stringify(written)}`);
  const toast = g.get('toast');
  assert.equal(textOf(toast).trim(), INVITE_COPIED, `トーストの文: ${textOf(toast)}`);
  assert.equal(SHARE_TEXT.inviteCopied, INVITE_COPIED);
});

// ---------------------------------------------------------------- 押した操作の中で呼ぶ（ブラウザは、押した操作の外では共有メニュー・新しいタブ・コピーを止めることがある）

for (const device of PHONES) {
  test(`押した操作の中 ${device}：share を呼んだその場で（await の前に）shareText が呼ばれている`, async () => {
    await withInvite(full(device), async ({ invite, calls }) => {
      const p = invite.share(POST);
      assert.deepEqual(calls, [['shareText', { text: POST }]], 'share を呼んだその場で shareText が呼ばれていない');
      assert.equal(await p, null);
    });
  });
}

test('押した操作の中 pc：share を呼んだその場で openUrl が呼ばれ、開けなければその場で copy も呼ばれている', async () => {
  await withInvite(full('pc', { openUrl: () => false }), async ({ invite, calls, X, SHARE_TEXT }) => {
    const p = invite.share(POST);
    assert.deepEqual(calls, [X, ['copy', POST]], 'share を呼んだその場で openUrl と copy が呼ばれていない');
    assert.equal(await p, SHARE_TEXT.inviteCopied);
  });
});

test('shareText がその場で例外を投げても、Xへ進む', async () => {
  await withInvite(full('ios', { shareText: thrown }), async ({ invite, calls, X }) => {
    assert.equal(await invite.share(POST), null);
    assert.deepEqual(calls, [['shareText', { text: POST }], X]);
  });
});

// ---------------------------------------------------------------- 共有メニューがうまくいかなかったあと（レビューの指摘から）

for (const device of PHONES) {
  test(`失敗のあと ${device}：共有メニューが AbortError 以外で失敗したら、次に押したときは共有メニューを使わず、その場でXを開く`, async () => {
    await withInvite(full(device, { shareText: denied }), async ({ invite, calls, X }) => {
      assert.equal(await invite.share(POST), null);
      await settle();
      assert.deepEqual(calls, [['shareText', { text: POST }], X], '前提：1回目は共有メニューのあとXへ');
      const p = invite.share(POST);
      assert.deepEqual(calls, [['shareText', { text: POST }], X, X], '2回目に押したその場でXが開いていない（または共有メニューをまた使った）');
      assert.equal(await p, null);
    });
  });

  test(`やめたあと ${device}：共有メニューをやめた（AbortError）あとは、次もまた共有メニューを使う`, async () => {
    await withInvite(full(device, { shareText: abort }), async ({ invite, calls }) => {
      assert.equal(await invite.share(POST), null);
      assert.equal(await invite.share(POST), null);
      await settle();
      assert.deepEqual(calls, [['shareText', { text: POST }], ['shareText', { text: POST }]]);
    });
  });

  test(`終わらないあと ${device}：sheetWaitSec たってXへ進んだあとは、前の共有メニューが遅れて失敗しても何もしない。その後も共有メニューは使わず、押すたびにXを1回開く`, async () => {
    const sheet = deferred();
    let n = 0;
    const shareText = () => {
      n += 1;
      return n === 1 ? sheet.promise : Promise.resolve();
    };
    await withInvite(full(device, { shareText }), async ({ invite, calls, clock, X, SHARE }) => {
      const start = clock.t;
      const first = invite.share(POST);
      await settle();
      clock.t = start + SHARE.sheetWaitSec;
      assert.equal(await invite.share(POST), null);
      assert.deepEqual(calls, [['shareText', { text: POST }], X], '前提：sheetWaitSec たってXへ');
      // 前の共有メニューが、遅れて失敗する
      sheet.reject(named('NotAllowedError'));
      assert.equal(await first, null, '遅れて終わった1回目は、知らせる文を返さない');
      await settle();
      assert.deepEqual(calls, [['shareText', { text: POST }], X], '押していないのに、Xやコピーがまた動いた');
      // そのあと押すと、共有メニューは使わず、その場でXを1回
      const p = invite.share(POST);
      assert.deepEqual(calls, [['shareText', { text: POST }], X, X]);
      assert.equal(await p, null);
    });
  });
}
