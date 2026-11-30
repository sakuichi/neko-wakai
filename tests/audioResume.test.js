// iOS で、シェアや別のアプリに切り替えて戻ると、BGM・猫の声が鳴らなくなることがある問題の再現テスト。
// iOS の AudioContext は、中断されると「interrupted」という独自の状態になったり、
// 「running」のまま無音になったりする。どちらも、戻ってからの最初のタップで作り直せば鳴る（docs/spec.md 13.2）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSound } from '../src/ui/sound.js';
import { createMusic } from '../src/ui/music.js';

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

// 作られた AudioContext をすべて記録する、偽の AudioContext。
// 各インスタンスは、作ったノードの種類ごとの数（made）を持つ
function fakeAudio() {
  const instances = [];
  const param = (value) => ({
    value,
    setValueAtTime() {},
    setTargetAtTime() {},
    linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {},
    cancelScheduledValues() {},
  });
  class FakeAudioContext {
    constructor() {
      instances.push(this);
      this.state = 'running';
      this.currentTime = 0;
      this.sampleRate = 100;
      this.made = {};
      this.destination = this.node('destination');
    }
    node(kind, extra = {}) {
      this.made[kind] = (this.made[kind] ?? 0) + 1;
      return { kind, connect: (to) => to, disconnect() {}, ...extra };
    }
    resume() {
      this.state = 'running';
      return Promise.resolve();
    }
    suspend() {
      this.state = 'suspended';
      return Promise.resolve();
    }
    close() {
      this.state = 'closed';
      return Promise.resolve();
    }
    createBuffer(channels, length) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return { getChannelData: (ch) => data[ch] };
    }
    createBufferSource() {
      return this.node('bufferSource', { buffer: null, loop: false, playbackRate: param(1), start() {}, stop() {} });
    }
    createGain() {
      return this.node('gain', { gain: param(1) });
    }
    createBiquadFilter() {
      return this.node('filter', { type: 'lowpass', frequency: param(350), Q: param(1), gain: param(0) });
    }
    createOscillator() {
      return this.node('oscillator', { type: 'sine', frequency: param(440), detune: param(0), start() {}, stop() {} });
    }
    createDynamicsCompressor() {
      return this.node('compressor', { threshold: param(0), knee: param(0), ratio: param(1), attack: param(0), release: param(0) });
    }
    createConvolver() {
      return this.node('convolver', { buffer: null });
    }
  }
  return { FakeAudioContext, instances };
}

// 画面の表示・非表示（別のアプリへの切り替え）を起こせる、偽の document
function fakeDocument() {
  const listeners = [];
  const doc = {
    hidden: false,
    addEventListener(type, fn) {
      if (type === 'visibilitychange') listeners.push(fn);
    },
  };
  const setHidden = (hidden) => {
    doc.hidden = hidden;
    for (const fn of listeners) fn();
  };
  return { doc, leave: () => setHidden(true), back: () => setHidden(false) };
}

function globals(FakeAudioContext, doc, stored = {}) {
  return {
    window: { AudioContext: FakeAudioContext },
    document: doc,
    localStorage: { getItem: (k) => stored[k] ?? null, setItem() {} },
    navigator: {},
    // BGM の先読みタイマー・後片付けのタイマーを本当に動かすと、テストが終わらなくなるので止めておく
    setInterval: () => 0,
    clearInterval() {},
    setTimeout: () => 0,
  };
}

const last = (list) => list[list.length - 1];

// ---- 猫の声（効果音） ----

test('効果音：iOS の「中断中」(interrupted) になっていても、次のタップで猫の声が鳴るようになる', () => {
  const { FakeAudioContext, instances } = fakeAudio();
  const { doc } = fakeDocument();
  withGlobals(globals(FakeAudioContext, doc), () => {
    const sound = createSound();
    sound.unlock();
    instances[0].state = 'interrupted';
    sound.unlock();
    // resume で戻ったように見えても無音のことがあるので、作り直す
    assert.equal(instances.length, 2, '作り直した');
    assert.equal(instances[0].state, 'closed', '古いほうを閉じた');
    const ac = last(instances);
    assert.equal(ac.state, 'running');
    const before = ac.made.oscillator ?? 0;
    sound.meow();
    assert.ok((ac.made.oscillator ?? 0) > before, '鳴らす音が、動いている AudioContext に作られる');
  });
});

test('効果音：別のアプリから戻ったら、最初のタップで作り直す（古いほうは閉じる）', () => {
  const { FakeAudioContext, instances } = fakeAudio();
  const { doc, leave, back } = fakeDocument();
  withGlobals(globals(FakeAudioContext, doc), () => {
    const sound = createSound();
    sound.unlock();
    leave();
    back();
    // iOS では「running」のまま無音になることがあるので、状態に関係なく作り直す
    assert.equal(instances.length, 1, 'タップの前には作り直さない');
    assert.notEqual(instances[0].state, 'closed', 'タップの前には閉じない');
    sound.unlock();
    assert.equal(instances.length, 2, '作り直した');
    assert.equal(instances[0].state, 'closed', '古いほうを閉じた');
    const before = instances[1].made.oscillator ?? 0;
    sound.meow();
    assert.ok((instances[1].made.oscillator ?? 0) > before, '新しいほうで鳴る');
  });
});

test('効果音：作り直すのは戻ってからの最初のタップだけ（2回目以降・切り替えていないときは作り直さない）', () => {
  const { FakeAudioContext, instances } = fakeAudio();
  const { doc, leave, back } = fakeDocument();
  withGlobals(globals(FakeAudioContext, doc), () => {
    const sound = createSound();
    sound.unlock();
    sound.unlock();
    sound.unlock();
    assert.equal(instances.length, 1);
    leave();
    back();
    sound.unlock();
    sound.unlock();
    sound.unlock();
    assert.equal(instances.length, 2);
  });
});

test('効果音：OFF の間に戻ってタップしても作らない。ON にしたら新しく作って鳴る', () => {
  const { FakeAudioContext, instances } = fakeAudio();
  const { doc, leave, back } = fakeDocument();
  withGlobals(globals(FakeAudioContext, doc), () => {
    const sound = createSound();
    sound.unlock();
    sound.setEnabled(false);
    leave();
    back();
    sound.unlock();
    assert.equal(instances.length, 1);
    sound.setEnabled(true);
    assert.equal(instances.length, 2);
    assert.equal(instances[1].state, 'running');
    const before = instances[1].made.oscillator ?? 0;
    sound.meow();
    assert.ok((instances[1].made.oscillator ?? 0) > before);
  });
});

// ---- BGM ----

function makeMusic() {
  const clicks = [];
  const button = { addEventListener: (type, fn) => clicks.push(fn), setAttribute() {}, classList: { toggle() {} } };
  const music = createMusic({ button, titleEl: { textContent: '' } });
  return { music, click: () => clicks.forEach((fn) => fn()) };
}

test('BGM：iOS の「中断中」(interrupted) になっていても、次のタップで鳴り直す（古いほうは閉じる）', () => {
  const { FakeAudioContext, instances } = fakeAudio();
  const { doc } = fakeDocument();
  withGlobals(globals(FakeAudioContext, doc), () => {
    const { music } = makeMusic();
    music.unlock();
    assert.equal(instances[0].made.convolver, 1, '曲が鳴り始めた');
    instances[0].state = 'interrupted';
    music.unlock();
    const ac = last(instances);
    assert.notEqual(ac, instances[0], '作り直した');
    assert.equal(instances[0].state, 'closed');
    assert.equal(ac.state, 'running');
    assert.equal(ac.made.convolver, 1, '新しいほうで曲が鳴り始めた');
  });
});

test('BGM：別のアプリに切り替えたら止め、戻ってからの最初のタップで作り直して鳴らす（2回目以降は作り直さない）', () => {
  const { FakeAudioContext, instances } = fakeAudio();
  const { doc, leave, back } = fakeDocument();
  withGlobals(globals(FakeAudioContext, doc), () => {
    const { music } = makeMusic();
    music.unlock();
    leave();
    assert.equal(instances[0].state, 'suspended', '裏にいる間は止める');
    back();
    music.unlock();
    assert.equal(instances.length, 2);
    assert.equal(instances[0].state, 'closed');
    assert.equal(instances[1].state, 'running');
    assert.equal(instances[1].made.convolver, 1, '新しいほうで曲が鳴り始めた');
    music.unlock();
    music.unlock();
    assert.equal(instances.length, 2);
    assert.equal(instances[1].made.convolver, 1, '曲を頭から鳴らし直さない');
  });
});

test('BGM：OFF の間に戻ってタップしても作らない。曲を選び直したら新しく作って鳴る', () => {
  const { FakeAudioContext, instances } = fakeAudio();
  const { doc, leave, back } = fakeDocument();
  withGlobals(globals(FakeAudioContext, doc, { 'neko-wakai:bgm': 'off' }), () => {
    const { music, click } = makeMusic();
    music.unlock();
    leave();
    back();
    music.unlock();
    assert.equal(instances.length, 0, 'OFF の間は作らない');
    // 曲名をタップして、OFF → 最初の曲に切り替える
    click();
    assert.equal(instances.length, 1);
    assert.equal(instances[0].state, 'running');
    assert.equal(instances[0].made.convolver, 1, '曲が鳴り始めた');
  });
});
