// 選擇主螢幕要投影到哪個螢幕（Window Management API，Chrome 與 Edge 支援）。
// 其他瀏覽器照常使用，全螢幕會開在視窗目前所在的螢幕。
import { h } from './ui.js';

let details = null; // 取得權限後的 ScreenDetails，插拔螢幕時會自動更新
let chosen = null;
let picked = null; // 使用者親手選的；chosen 可能只是預設值

// 後台先選好螢幕時，用座標告訴主螢幕是哪一台（screen.html?display=1920,0）
export const displayKey = (s) => `${s.left},${s.top}`;
const requested = new URLSearchParams(location.search).get('display');

export const describe = (s, i) =>
  `${s.label || `螢幕 ${i + 1}`}（${s.isInternal ? '內建' : '外接'} ${s.width}×${s.height}）`;

export function mountDisplayPicker(root) {
  const message = (text) => root.replaceChildren(h('p', { class: 'display-note' }, text));

  function render() {
    const { screens } = details;
    // 親手選的螢幕還在就保留；其次是後台選的；否則預設外接螢幕（投影線鬆掉再接回時會回到外接）
    if (!screens.includes(picked)) picked = null;
    chosen = picked
      || screens.find((s) => displayKey(s) === requested)
      || screens.find((s) => !s.isInternal && !s.isPrimary)
      || screens.find((s) => !s.isInternal)
      || screens[0];
    if (screens.length < 2) {
      message('目前只偵測到一個螢幕。接上外接螢幕後，在系統的顯示器設定選「延伸」，不要用「鏡像」，這裡會自動更新。');
      return;
    }
    root.replaceChildren(h('fieldset', { class: 'displays' },
      h('legend', {}, '投影到'),
      h('div', { class: 'choice-row' }, ...screens.map((s, i) => h('label', { class: 'choice' },
        h('input', { type: 'radio', name: 'display', checked: s === chosen, onchange: () => { chosen = picked = s; } }),
        describe(s, i))))));
  }

  async function load() {
    try {
      details = await window.getScreenDetails();
      details.addEventListener('screenschange', render);
      render();
    } catch {
      message('沒有取得「管理視窗」權限，全螢幕會開在這個視窗所在的螢幕。要指定螢幕，請點網址列左邊的圖示，允許「視窗管理」後重新整理。');
    }
  }

  async function init() {
    if (!window.getScreenDetails) {
      message('這個瀏覽器不能指定螢幕，請改用 Chrome 或 Edge，或先把視窗拖到外接螢幕再開始。');
      return;
    }
    const permission = await navigator.permissions.query({ name: 'window-management' }).catch(() => null);
    if (permission?.state === 'granted') { load(); return; }
    root.replaceChildren(
      h('button', { class: 'btn is-quiet', type: 'button', onclick: load }, '選擇投影螢幕'),
      h('p', { class: 'display-note' }, '有外接螢幕時使用。瀏覽器會詢問權限，請按允許。'));
  }

  init();
}

/** 在選定的螢幕開全螢幕；沒選或那台失敗時，退回視窗目前所在的螢幕。 */
export async function enterFullscreen() {
  const el = document.documentElement;
  const screen = details?.screens.includes(chosen) ? chosen : null;
  try {
    await el.requestFullscreen?.(screen ? { screen } : undefined);
  } catch {
    if (screen) await el.requestFullscreen().catch(() => {});
  }
}
