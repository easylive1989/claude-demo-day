import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createGasEnv } from './gas-env.mjs';

const PW = 'secret123';
const BEFORE_DEADLINE = '2026-12-29T15:00:00Z'; // 12/29 23:00 台北
const AFTER_DEADLINE = '2026-12-29T16:00:01Z'; // 12/30 00:00:01 台北

function makeEnv() {
  const env = createGasEnv({ properties: { ADMIN_PASSWORD: PW } });
  env.context.setup();
  env.setNow(BEFORE_DEADLINE);
  return env;
}

const admin = (env, op, extra = {}) => env.post({ action: 'admin', password: PW, op, ...extra });

function importLuma(env, emails) {
  return admin(env, 'importLuma', { entries: emails.map((email) => ({ email })) });
}

function submit(env, overrides = {}) {
  return env.post({
    action: 'submit',
    title: '我的煙火',
    name: 'Paul',
    email: 'a@example.com',
    link_url: 'https://example.com/fw',
    category: 'fireworks',
    ...overrides,
  });
}

/** 投稿並由後台審核通過，回傳 work_id。 */
function submitApproved(env, overrides) {
  const id = submit(env, overrides).data.work_id;
  assert.equal(admin(env, 'updateWork', { work_id: id, patch: { status: 'published' } }).ok, true);
  return id;
}

const voter = (n) => `voter${n}@example.com`;

describe('setup', () => {
  test('建立所有工作表與預設設定', () => {
    const env = makeEnv();
    for (const name of ['Submitters', 'Works', 'Votes', 'Config', 'LumaList']) {
      assert.ok(env.sheets[name], `缺少工作表 ${name}`);
    }
    const state = env.get({ action: 'state' });
    assert.equal(state.ok, true);
    assert.equal(state.data.votes_per_voter, 5);
    assert.equal(state.data.wall_open, false);
    assert.equal(state.data.voting_open, false);
    assert.equal(state.data.submission_open, true);
    assert.equal(state.data.voting_ended, false);
  });

  test('沒有密碼時 setup 會自動產生', () => {
    const env = createGasEnv();
    env.context.setup();
    assert.match(env.state.properties.ADMIN_PASSWORD, /^[0-9a-f-]{8}$/);
  });
});

describe('投稿', () => {
  let env;
  beforeEach(() => {
    env = makeEnv();
    importLuma(env, ['a@example.com', 'b@example.com']);
    admin(env, 'setConfig', { patch: { wall_open: true } });
  });

  test('已報名者可投稿，審核通過後才出現在作品牆', () => {
    const res = submit(env);
    assert.equal(res.ok, true, res.message);
    assert.match(res.data.work_id, /^w_/);
    assert.deepEqual(env.get({ action: 'works' }).data, []);
    admin(env, 'updateWork', { work_id: res.data.work_id, patch: { status: 'published' } });
    const works = env.get({ action: 'works' }).data;
    assert.equal(works.length, 1);
    assert.equal(works[0].title, '我的煙火');
    assert.equal(works[0].bonus, true);
    assert.equal(works[0].email, undefined, '公開資料不可含 Email');
  });

  test('Email 大小寫不同仍視為同一人', () => {
    assert.equal(submit(env, { email: 'A@Example.com' }).ok, true);
  });

  test('未報名者被拒絕', () => {
    const res = submit(env, { email: 'nobody@example.com' });
    assert.equal(res.error, 'NOT_REGISTERED');
  });

  test('關閉 Luma 檢查後任何人都可投稿', () => {
    admin(env, 'setConfig', { patch: { luma_check: false } });
    assert.equal(submit(env, { email: 'nobody@example.com' }).ok, true);
  });

  test('每人最多 2 件', () => {
    assert.equal(submit(env).ok, true);
    assert.equal(submit(env, { title: '第二件' }).ok, true);
    const res = submit(env, { title: '第三件' });
    assert.equal(res.error, 'LIMIT_REACHED');
    assert.equal(submit(env, { email: 'b@example.com' }).ok, true);
  });

  test('必填與格式驗證', () => {
    assert.equal(submit(env, { title: '  ' }).error, 'VALIDATION');
    assert.equal(submit(env, { name: '' }).error, 'VALIDATION');
    assert.equal(submit(env, { email: 'not-an-email' }).error, 'VALIDATION');
    assert.equal(submit(env, { link_url: 'javascript:alert(1)' }).error, 'VALIDATION');
    assert.equal(submit(env, { link_url: 'example.com' }).error, 'VALIDATION');
    assert.equal(submit(env, { title: 'x'.repeat(61) }).error, 'VALIDATION');
  });

  test('截止時間過後不能投稿', () => {
    env.setNow(AFTER_DEADLINE);
    assert.equal(submit(env).error, 'SUBMISSION_CLOSED');
    assert.equal(env.get({ action: 'state' }).data.submission_open, false);
  });

  test('後台可手動關閉投稿', () => {
    admin(env, 'setConfig', { patch: { submission_open: false } });
    assert.equal(submit(env).error, 'SUBMISSION_CLOSED');
  });

  test('以 = 開頭的內容不會變成試算表公式', () => {
    submitApproved(env, { title: '=HYPERLINK("x")' });
    const row = env.sheets.Works.rows[1];
    assert.equal(row[2], '=HYPERLINK("x")');
    assert.equal(env.get({ action: 'works' }).data[0].title, '=HYPERLINK("x")');
  });

  describe('鎖與重送', () => {
    const ID = 'abcdef012345';
    const works = () => admin(env, 'overview').data.works;

    test('鎖被佔住時回 BUSY、不寫入，而且不久等', () => {
      env.lock.busy = true;
      assert.equal(submit(env, { submit_id: ID }).error, 'BUSY');
      assert.ok(env.lock.waitMs <= 8000);
      env.lock.busy = false;
      assert.equal(works().length, 0);
      assert.equal(submit(env, { submit_id: ID }).ok, true);
      assert.equal(works().length, 1);
    });

    test('未報名者不用排隊就會被拒絕', () => {
      env.lock.busy = true;
      assert.equal(submit(env, { email: 'x@example.com' }).error, 'NOT_REGISTERED');
    });

    test('Luma 名單與開啟試算表都不佔鎖，放鎖前有 flush', () => {
      const during = [];
      const luma = env.sheets.LumaList;
      const read = luma.getRange.bind(luma);
      luma.getRange = (...a) => { during.push(env.lock.held); return read(...a); };
      const flushed = env.counters.flushed;
      assert.equal(submit(env).ok, true);
      assert.ok(during.length && during.every((held) => !held));
      assert.equal(env.counters.flushed, flushed + 1);
    });

    test('同一個編號重送只寫一件，並回同一件作品', () => {
      const first = submit(env, { submit_id: ID });
      const again = submit(env, { submit_id: ID });
      assert.deepEqual(again, first);
      assert.equal(works().length, 1);
      assert.equal(submit(env, { submit_id: '0123456789ab' }).ok, true, '重送不佔件數');
    });

    test('截止後重送已寫入的作品仍回成功', () => {
      const first = submit(env, { submit_id: ID });
      env.setNow(AFTER_DEADLINE);
      assert.deepEqual(submit(env, { submit_id: ID }), first);
      assert.equal(submit(env, { submit_id: '0123456789ab' }).error, 'SUBMISSION_CLOSED');
    });

    test('等鎖時同一人剛好寫入，不會重複建立投稿者或超過件數', () => {
      env.lock.onAcquire = () => {
        env.lock.onAcquire = null;
        env.lock.held = false; // 模擬這兩件在我們拿到鎖之前先寫完
        submit(env, { title: '一' });
        submit(env, { title: '二' });
        env.lock.held = true;
      };
      assert.equal(submit(env, { title: '三' }).error, 'LIMIT_REACHED');
      assert.equal(works().length, 2);
      assert.equal(env.sheets.Submitters.getLastRow(), 2);
    });

    test('別人的編號或格式錯誤會被拒絕', () => {
      submit(env, { submit_id: ID });
      assert.equal(submit(env, { submit_id: ID, email: 'b@example.com' }).error, 'VALIDATION');
      assert.equal(submit(env, { submit_id: 'nope' }).error, 'VALIDATION');
      assert.equal(works().length, 1);
    });
  });

  test('寫入時有取鎖', () => {
    const before = env.counters.lockAcquired;
    submit(env);
    assert.ok(env.counters.lockAcquired > before);
  });
});

describe('作品牆公開', () => {
  let env;
  let workId;
  beforeEach(() => {
    env = makeEnv();
    admin(env, 'setConfig', { patch: { luma_check: false } });
    workId = submitApproved(env, { category: 'game' });
  });

  test('預設不公開，清單拿不到', () => {
    const res = env.get({ action: 'works' });
    assert.equal(res.error, 'WALL_CLOSED');
    assert.equal(res.data, undefined);
  });

  test('後台可以公開，也可以再關起來（不受作品快取影響）', () => {
    admin(env, 'setConfig', { patch: { wall_open: true } });
    assert.equal(env.get({ action: 'state' }).data.wall_open, true);
    assert.equal(env.get({ action: 'works' }).data.length, 1);
    admin(env, 'setConfig', { patch: { wall_open: false } });
    assert.equal(env.get({ action: 'works' }).error, 'WALL_CLOSED');
  });

  describe('到點自動公開', () => {
    const AT = '2026-12-30T11:40:00Z'; // 19:40 台北
    const isOpen = () => {
      const open = env.get({ action: 'state' }).data.wall_open;
      assert.equal(env.get({ action: 'wall' }).data.open, open, '頁面與狀態要一致');
      assert.equal(env.get({ action: 'works' }).ok, open);
      assert.equal(admin(env, 'overview').data.config.wall_open, open);
      return open;
    };
    const set = (patch) => { admin(env, 'setConfig', { patch }); env.clearCache(); };

    test('19:40 前不公開，時間一到就公開，不受設定快取影響', () => {
      env.setNow('2026-12-30T11:39:59Z');
      assert.equal(isOpen(), false);
      env.setNow(AT);
      assert.equal(isOpen(), true);
    });

    test('提早試開再關閉，到點仍會自動公開', () => {
      set({ wall_open: true });
      assert.equal(isOpen(), true);
      set({ wall_open: false });
      assert.equal(isOpen(), false);
      env.setNow(AT);
      assert.equal(isOpen(), true);
    });

    test('到點後可以關閉，也可以再打開', () => {
      env.setNow(AT);
      set({ wall_open: false });
      assert.equal(isOpen(), false);
      set({ wall_opens_at: AT });
      assert.equal(isOpen(), false, '沒改時間只存規則，不會又打開');
      set({ wall_open: true });
      assert.equal(isOpen(), true);
    });

    test('改公開時間會重新啟用自動公開', () => {
      env.setNow(AT);
      set({ wall_open: false });
      set({ wall_opens_at: '2026-12-30T12:10:00Z' });
      assert.equal(isOpen(), false);
      env.setNow('2026-12-30T12:10:00Z');
      assert.equal(isOpen(), true);
      assert.equal(admin(env, 'setConfig', { patch: { wall_opens_at: 'abc' } }).error, 'VALIDATION');
    });
  });

  test('未公開時，單件作品連結與投票仍可用', () => {
    admin(env, 'setConfig', { patch: { voting_open: true } });
    assert.equal(env.get({ action: 'work', id: workId }).data.work_id, workId);
    assert.equal(env.post({ action: 'vote', email: voter(1), work_id: workId }).ok, true);
  });

  test('未公開時，後台仍看得到所有作品', () => {
    assert.equal(admin(env, 'overview').data.works.length, 1);
  });
});

describe('審核', () => {
  let env;
  const review = (id, status) => admin(env, 'updateWork', { work_id: id, patch: { status } });
  const wall = () => env.get({ action: 'wall' }).data;
  beforeEach(() => {
    env = makeEnv();
    admin(env, 'setConfig', { patch: { luma_check: false, max_works_per_submitter: 1 } });
  });

  test('待審作品打不開也不能投票，會說明還在審核', () => {
    admin(env, 'setConfig', { patch: { voting_open: true } });
    const id = submit(env).data.work_id;
    assert.equal(env.get({ action: 'work', id }).error, 'WORK_PENDING');
    assert.equal(env.post({ action: 'vote', email: voter(1), work_id: id }).error, 'WORK_PENDING');
    review(id, 'published');
    assert.equal(env.get({ action: 'work', id }).ok, true);
  });

  test('未公開時列出投稿成功的作品，只有名稱、作者、類型', () => {
    const id = submit(env).data.work_id;
    assert.deepEqual(wall(), { open: false, lineup: [{ title: '我的煙火', author_name: 'Paul', category: 'fireworks' }] });
    review(id, 'published');
    assert.equal(wall().lineup.length, 1);
    review(id, 'hidden');
    assert.deepEqual(wall().lineup, [], '不通過的要移除');
  });

  test('投稿名單不含範例，公開後只列審核通過的', () => {
    admin(env, 'addWork', { title: '範例', author_name: '主辦方', link_url: 'https://example.com/s', is_sample: true });
    submit(env);
    submitApproved(env, { email: 'b@example.com', title: '通過的' });
    assert.deepEqual(wall().lineup.map((w) => w.title), ['我的煙火', '通過的']);
    admin(env, 'setConfig', { patch: { wall_open: true } });
    assert.equal(wall().open, true);
    assert.equal(wall().lineup, undefined);
    assert.deepEqual(wall().works.map((w) => w.title), ['範例', '通過的']);
    assert.deepEqual(wall().pending, [{ title: '我的煙火', author_name: wall().pending[0].author_name, category: 'fireworks' }], '待審的只給名稱，不給編號與連結');
    assert.deepEqual(env.get({ action: 'works' }).data.map((w) => w.title), ['範例', '通過的'], '主螢幕不播待審的');
  });

  test('不通過的作品頁說明原因，不洩漏作品內容', () => {
    const id = submit(env).data.work_id;
    review(id, 'hidden');
    const res = env.get({ action: 'work', id });
    assert.equal(res.error, 'WORK_REJECTED');
    assert.equal(res.data, undefined);
  });

  test('公開後審核，會從審核中變成可以試玩或移除', () => {
    const a = submit(env).data.work_id;
    const b = submit(env, { email: 'b@example.com', title: '第二件' }).data.work_id;
    admin(env, 'setConfig', { patch: { wall_open: true } });
    assert.equal(wall().pending.length, 2);
    review(a, 'published');
    review(b, 'hidden');
    assert.deepEqual(wall().pending, []);
    assert.deepEqual(wall().works.map((w) => w.work_id), [a]);
  });

  test('不通過的不佔件數，可以重投', () => {
    const id = submit(env).data.work_id;
    assert.equal(submit(env, { title: '第二件' }).error, 'LIMIT_REACHED');
    review(id, 'hidden');
    assert.equal(submit(env, { title: '改好了' }).ok, true);
  });

  test('總覽有待審件數，手動新增的直接通過', () => {
    submit(env);
    admin(env, 'addWork', { title: '手動', author_name: '主辦方', link_url: 'https://example.com/m' });
    const { stats } = admin(env, 'overview').data;
    assert.deepEqual([stats.works, stats.pending, stats.published], [2, 1, 1]);
  });
});

describe('投票', () => {
  let env;
  let workIds;
  beforeEach(() => {
    env = makeEnv();
    admin(env, 'setConfig', { patch: { luma_check: false } });
    workIds = [];
    for (let i = 0; i < 7; i++) {
      workIds.push(submitApproved(env, { email: `u${i}@example.com`, title: `作品${i}`, category: 'game' }));
    }
  });

  const vote = (workId, v = voter(1)) => env.post({ action: 'vote', work_id: workId, email: v });

  test('投票未開放時拒絕', () => {
    assert.equal(vote(workIds[0]).error, 'VOTING_CLOSED');
  });

  test('開放後可投票並回傳剩餘票數', () => {
    admin(env, 'setConfig', { patch: { voting_open: true } });
    const res = vote(workIds[0]);
    assert.equal(res.ok, true, res.message);
    assert.equal(res.data.remaining, 4);
    assert.deepEqual(res.data.voted, [workIds[0]]);
    const mine = env.post({ action: 'myvotes', email: voter(1) }).data;
    assert.deepEqual(mine.voted, [workIds[0]]);
    assert.equal(mine.remaining, 4);
    assert.equal(mine.vote_ids.length, 1);
  });

  test('不可重複投同一作品', () => {
    admin(env, 'setConfig', { patch: { voting_open: true } });
    vote(workIds[0]);
    assert.equal(vote(workIds[0]).error, 'ALREADY_VOTED');
  });

  test('允許重複時可以重複投', () => {
    admin(env, 'setConfig', { patch: { voting_open: true, allow_repeat: true } });
    vote(workIds[0]);
    assert.equal(vote(workIds[0]).ok, true);
  });

  test('每人上限 5 票', () => {
    admin(env, 'setConfig', { patch: { voting_open: true } });
    for (let i = 0; i < 5; i++) assert.equal(vote(workIds[i]).ok, true);
    assert.equal(vote(workIds[5]).error, 'NO_VOTES_LEFT');
    assert.equal(vote(workIds[5], voter(2)).ok, true, '別人不受影響');
  });

  test('調整每人票數會即時生效', () => {
    admin(env, 'setConfig', { patch: { voting_open: true, votes_per_voter: '2' } });
    vote(workIds[0]);
    vote(workIds[1]);
    assert.equal(vote(workIds[2]).error, 'NO_VOTES_LEFT');
  });

  test('下架作品與範例作品不能投', () => {
    admin(env, 'setConfig', { patch: { voting_open: true } });
    admin(env, 'updateWork', { work_id: workIds[0], patch: { status: 'hidden' } });
    assert.equal(vote(workIds[0]).error, 'WORK_REJECTED');
    const sample = admin(env, 'addWork', {
      title: '範例煙火', author_name: '主辦方', link_url: 'https://example.com/sample', is_sample: true,
    }).data.work_id;
    assert.equal(vote(sample).error, 'VALIDATION');
  });

  test('投票只在寫入那一步取鎖，並在放鎖前 flush', () => {
    admin(env, 'setConfig', { patch: { voting_open: true } });
    const lockBefore = env.counters.lockAcquired;
    const flushBefore = env.counters.flushed;
    vote(workIds[0]);
    assert.equal(env.counters.lockAcquired, lockBefore + 1);
    assert.equal(env.counters.flushed, flushBefore + 1);
  });

  test('同時送出而超過規則的票，算票時不計入', () => {
    admin(env, 'setConfig', { patch: { voting_open: true } });
    // 模擬同一人的請求同時通過檢查：直接寫入 7 票，其中重複投作品0 一次
    const sheet = env.sheets.Votes;
    const raw = [0, 0, 1, 2, 3, 4, 5].map((i, n) => [`v_race${n}`, workIds[i], env.context.voterKey_(voter(9)), `2026-12-30T12:0${n}:00Z`]);
    raw.forEach((row) => sheet.appendRow(row));

    const mine = env.post({ action: 'myvotes', email: voter(9) }).data;
    assert.deepEqual(mine.voted, [workIds[0], workIds[1], workIds[2], workIds[3], workIds[4]]);
    assert.equal(mine.remaining, 0);
    assert.equal(vote(workIds[6], voter(9)).error, 'NO_VOTES_LEFT');

    const overview = admin(env, 'overview').data;
    assert.equal(overview.stats.votes, 5);
    assert.equal(overview.stats.votes_ignored, 2);
    const votesOf = (id) => overview.works.find((w) => w.work_id === id).votes;
    assert.equal(votesOf(workIds[0]), 1, '重複的票只算一次');
    assert.equal(votesOf(workIds[5]), 0, '第 6 票不算');

    const results = admin(env, 'overview').data.works;
    assert.equal(results.reduce((sum, r) => sum + r.votes, 0), 5);
  });

  describe('前端產生的投票編號', () => {
    const voteWithId = (workId, voteId, v = voter(1)) =>
      env.post({ action: 'vote', work_id: workId, email: v, vote_id: voteId });

    test('同一個編號重送只寫一次，並回成功', () => {
      admin(env, 'setConfig', { patch: { voting_open: true } });
      const first = voteWithId(workIds[0], 'c_retry0001');
      const again = voteWithId(workIds[0], 'c_retry0001');
      assert.equal(first.ok, true, first.message);
      assert.equal(again.ok, true, again.message);
      assert.deepEqual(again.data, first.data);
      assert.deepEqual(first.data.vote_ids, ['c_retry0001']);
      assert.equal(env.sheets.Votes.getLastRow(), 2, '只多一列');
    });

    test('投票關閉後，重送已寫入的票仍回成功', () => {
      admin(env, 'setConfig', { patch: { voting_open: true } });
      voteWithId(workIds[0], 'c_late00001');
      admin(env, 'setConfig', { patch: { voting_open: false } });
      assert.equal(voteWithId(workIds[0], 'c_late00001').ok, true);
      assert.equal(voteWithId(workIds[1], 'c_late00002').error, 'VOTING_CLOSED');
    });

    test('同時重送而寫了兩列，算票時只算一次', () => {
      admin(env, 'setConfig', { patch: { voting_open: true, allow_repeat: true } });
      const sheet = env.sheets.Votes;
      sheet.appendRow(['c_dup000001', workIds[0], env.context.voterKey_(voter(2)), '2026-12-30T12:00:00Z']);
      sheet.appendRow(['c_dup000001', workIds[0], env.context.voterKey_(voter(2)), '2026-12-30T12:00:01Z']);
      const mine = env.post({ action: 'myvotes', email: voter(2) }).data;
      assert.deepEqual(mine.voted, [workIds[0]]);
      assert.equal(mine.remaining, 4);
    });

    test('別人的編號或格式錯誤會被拒絕', () => {
      admin(env, 'setConfig', { patch: { voting_open: true } });
      voteWithId(workIds[0], 'c_owner0001', voter(3));
      assert.equal(voteWithId(workIds[0], 'c_owner0001', voter(4)).error, 'VALIDATION');
      assert.equal(voteWithId(workIds[0], 'bad id!').error, 'VALIDATION');
    });
  });

  test('沒有 Email 或格式錯誤不能投票', () => {
    admin(env, 'setConfig', { patch: { voting_open: true } });
    assert.equal(vote(workIds[0], '').error, 'EMAIL_REQUIRED');
    assert.equal(env.post({ action: 'vote', work_id: workIds[0], voter_id: 'old-device-0001' }).error, 'EMAIL_REQUIRED');
    assert.equal(vote(workIds[0], 'abc').error, 'VALIDATION');
    assert.equal(env.sheets.Votes.getLastRow(), 1);
  });

  test('同一個 Email 換裝置、換大小寫仍是同一個人', () => {
    admin(env, 'setConfig', { patch: { voting_open: true } });
    for (let i = 0; i < 5; i++) vote(workIds[i], 'same@example.com');
    assert.equal(vote(workIds[5], ' SAME@Example.com ').error, 'NO_VOTES_LEFT');
    assert.equal(env.post({ action: 'myvotes', email: 'Same@example.com' }).data.voted.length, 5);
    assert.equal(admin(env, 'overview').data.stats.voters, 1);
  });

  test('開啟名單檢查時，只有報名者能投票', () => {
    importLuma(env, ['in@example.com']);
    admin(env, 'setConfig', { patch: { voting_open: true, luma_check: true } });
    const denied = vote(workIds[0], 'out@example.com');
    assert.equal(denied.error, 'NOT_REGISTERED');
    assert.match(denied.message, /投票$/);
    assert.equal(env.post({ action: 'myvotes', email: 'out@example.com' }).error, 'NOT_REGISTERED');
    assert.equal(vote(workIds[0], 'in@example.com').ok, true);
  });

  test('試算表不直接寫出投票者的 Email', () => {
    admin(env, 'setConfig', { patch: { voting_open: true } });
    vote(workIds[0], 'secret@example.com');
    assert.doesNotMatch(JSON.stringify(env.sheets.Votes.rows), /secret/);
  });

  test('票數與名次只有後台看得到，關閉投票後也不公開', () => {
    admin(env, 'setConfig', { patch: { voting_open: true, wall_open: true } });
    // 作品2: 3 票, 作品0: 2 票, 作品1: 2 票, 作品3: 1 票
    vote(workIds[2], voter(1)); vote(workIds[2], voter(2)); vote(workIds[2], voter(3));
    vote(workIds[0], voter(1)); vote(workIds[0], voter(2));
    vote(workIds[1], voter(3)); vote(workIds[1], voter(4));
    vote(workIds[3], voter(4));
    assert.equal(env.get({ action: 'works' }).data[0].votes, undefined);

    admin(env, 'setConfig', { patch: { voting_open: false } });
    const state = env.get({ action: 'state' }).data;
    assert.equal(state.voting_open, false);
    assert.equal(state.results, undefined);
    assert.equal(env.get({ action: 'works' }).data[0].rank, undefined);
    const top = admin(env, 'overview').data.works.sort((a, b) => a.rank - b.rank).slice(0, 4).map((r) => [r.title, r.votes, r.rank]);
    assert.deepEqual(top, [
      ['作品2', 3, 1],
      ['作品0', 2, 2],
      ['作品1', 2, 2],
      ['作品3', 1, 4],
    ]);
    assert.equal(vote(workIds[4]).error, 'VOTING_CLOSED');
  });

  test('煙火主題加分會影響排名', () => {
    admin(env, 'setConfig', { patch: { voting_open: true, bonus_votes: 2 } });
    const fw = submitApproved(env, { email: 'fw@example.com', category: 'fireworks', title: '煙火' });
    vote(workIds[0], voter(1)); vote(workIds[0], voter(2));
    vote(fw, voter(3));
    const first = admin(env, 'overview').data.works.filter((w) => w.rank === 1);
    assert.deepEqual(first.map((w) => [w.title, w.votes]), [['煙火', 1]]);
  });
});

describe('管理後台', () => {
  let env;
  beforeEach(() => { env = makeEnv(); });

  test('密碼錯誤被拒絕', () => {
    const res = env.post({ action: 'admin', password: 'wrong', op: 'overview' });
    assert.equal(res.error, 'UNAUTHORIZED');
  });

  test('總覽含 Email、票數與統計', () => {
    importLuma(env, ['a@example.com']);
    submit(env);
    const data = admin(env, 'overview').data;
    assert.equal(data.works.length, 1);
    assert.equal(data.works[0].email, 'a@example.com');
    assert.equal(data.works[0].votes, 0);
    assert.equal(data.stats.luma, 1);
    assert.equal(data.config.votes_per_voter, 5);
  });

  test('匯入 Luma 名單會去重並取代舊名單', () => {
    importLuma(env, ['X@a.com', 'x@a.com', 'bad', 'y@a.com']);
    assert.equal(admin(env, 'overview').data.stats.luma, 2);
    importLuma(env, ['z@a.com']);
    assert.equal(admin(env, 'overview').data.stats.luma, 1);
  });

  describe('寫入卡住偵測', () => {
    const status = () => admin(env, 'lockStatus').data;

    test('平常與剛拿到鎖時不警告，寫完會清掉紀錄', () => {
      assert.deepEqual(status(), { stuck: false });
      env.context.withLock_('投稿', () => assert.deepEqual(status(), { stuck: false }));
      env.setNow(AFTER_DEADLINE);
      env.lock.busy = true;
      assert.deepEqual(status(), { stuck: false });
    });

    test('佔鎖太久會回報是誰、多久，而且不碰試算表', () => {
      env.setNow('2026-12-30T11:00:00Z');
      env.context.withLock_('投稿', () => {
        env.setNow('2026-12-30T11:00:35Z');
        env.context.SpreadsheetApp.getActiveSpreadsheet = () => { throw new Error('試算表沒回應'); };
        assert.deepEqual(status(), { stuck: true, seconds: 35, what: '投稿', since: '2026-12-30T11:00:00.000Z' });
      });
    });

    test('被強制終止而留下的紀錄不會誤報', () => {
      env.setNow('2026-12-30T11:00:00Z');
      env.context.noteLock_('投票');
      env.setNow('2026-12-30T11:05:00Z');
      assert.deepEqual(status(), { stuck: false });
      env.lock.busy = true;
      assert.deepEqual(status(), { stuck: false }, '紀錄已清掉');
    });

    test('沒有密碼查不到', () => {
      assert.equal(env.post({ action: 'admin', password: 'x', op: 'lockStatus' }).error, 'UNAUTHORIZED');
    });
  });

  test('修改作品桌號與狀態', () => {
    admin(env, 'setConfig', { patch: { luma_check: false } });
    const id = submitApproved(env);
    admin(env, 'updateWork', { work_id: id, patch: { demo_table: '3' } });
    assert.equal(env.get({ action: 'work', id }).data.demo_table, '3');
    admin(env, 'updateWork', { work_id: id, patch: { status: 'hidden' } });
    assert.equal(env.get({ action: 'work', id }).error, 'WORK_REJECTED');
    assert.equal(admin(env, 'updateWork', { work_id: id, patch: { status: 'weird' } }).error, 'VALIDATION');
  });

  test('未知設定與非數字被拒絕', () => {
    assert.equal(admin(env, 'setConfig', { patch: { foo: 1 } }).error, 'VALIDATION');
    assert.equal(admin(env, 'setConfig', { patch: { votes_per_voter: 'abc' } }).error, 'VALIDATION');
  });

  describe('投票到點自動開放', () => {
    const state = () => {
      const s = env.get({ action: 'state' }).data;
      assert.equal(admin(env, 'overview').data.config.voting_open, s.voting_open);
      return s.voting_open ? '開放' : (s.voting_ended ? '已結束' : '未開放');
    };
    const set = (patch) => { admin(env, 'setConfig', { patch }); env.clearCache(); return state(); };
    const AT = '2026-12-30T12:00:00Z'; // 20:00 台北

    test('20:00 一到就能投票', () => {
      importLuma(env, ['a@example.com']);
      const id = submitApproved(env);
      const vote = () => env.post({ action: 'vote', email: 'a@example.com', work_id: id });
      env.setNow('2026-12-30T11:59:59Z');
      assert.equal(state(), '未開放');
      assert.equal(vote().error, 'VOTING_CLOSED');
      env.setNow(AT);
      assert.equal(state(), '開放');
      assert.equal(vote().ok, true);
    });

    test('活動前試開再關閉，回到未開放，到點仍會自動開放', () => {
      assert.equal(set({ voting_open: false }), '未開放', '沒開放過就關閉');
      assert.equal(set({ voting_open: true }), '開放');
      assert.equal(set({ voting_open: false }), '未開放');
      env.setNow(AT);
      assert.equal(state(), '開放');
    });

    test('到點後關閉就是已結束，不會又自己打開，也可以重新開放', () => {
      env.setNow(AT);
      assert.equal(set({ voting_open: false }), '已結束');
      assert.equal(set({ voting_open: false }), '已結束', '再關一次');
      assert.equal(set({ votes_per_voter: 4, voting_opens_at: AT }), '已結束', '只存規則');
      assert.equal(set({ wall_open: false }), '已結束', '關閉作品牆不影響');
      assert.equal(set({ voting_open: true }), '開放');
      assert.equal(set({ voting_open: false }), '已結束');
    });

    describe('到點自動關閉', () => {
      const END = '2026-12-30T12:25:00Z'; // 20:25 台北

      test('20:25 一到就不能投，手動開放的也一樣', () => {
        importLuma(env, ['a@example.com']);
        const id = submitApproved(env);
        const vote = () => env.post({ action: 'vote', email: 'a@example.com', work_id: id });
        set({ voting_open: true });
        env.setNow('2026-12-30T12:24:59Z');
        assert.equal(vote().ok, true);
        env.setNow(END);
        assert.equal(state(), '已結束');
        assert.equal(admin(env, 'overview').data.config.voting_ended, true);
        assert.equal(env.post({ action: 'vote', email: 'a@example.com', work_id: id }).error, 'VOTING_CLOSED');
      });

      test('自動關閉後可以重新開放，之後要手動關', () => {
        env.setNow(END);
        assert.equal(set({ voting_open: true }), '開放');
        env.setNow('2026-12-30T13:00:00Z');
        assert.equal(state(), '開放');
        assert.equal(set({ voting_open: false }), '已結束');
      });

      test('關閉後把時間往後改，就會接著開放到新的時間', () => {
        env.setNow(END);
        assert.equal(state(), '已結束');
        assert.equal(set({ voting_closes_at: '2026-12-30T12:35:00Z' }), '開放');
        env.setNow('2026-12-30T12:35:00Z');
        assert.equal(state(), '已結束');
      });

      test('提早手動關閉後，改關閉時間不會又打開', () => {
        env.setNow(AT);
        set({ voting_open: false });
        assert.equal(set({ voting_closes_at: '2026-12-30T12:35:00Z' }), '已結束');
      });

      test('關閉時間要晚於開放時間', () => {
        const bad = (patch) => admin(env, 'setConfig', { patch }).error;
        assert.equal(bad({ voting_closes_at: AT }), 'VALIDATION');
        assert.equal(bad({ voting_opens_at: END }), 'VALIDATION');
        assert.equal(bad({ voting_closes_at: 'abc' }), 'VALIDATION');
      });
    });

    test('改開放時間會重新啟用', () => {
      env.setNow(AT);
      set({ voting_open: false });
      assert.equal(set({ voting_opens_at: '2026-12-30T12:15:00Z' }), '未開放');
      env.setNow('2026-12-30T12:15:00Z');
      assert.equal(state(), '開放');
      assert.equal(admin(env, 'setConfig', { patch: { voting_opens_at: 'abc' } }).error, 'VALIDATION');
    });
  });

  test('設定存進試算表，清掉快取後仍正確', () => {
    admin(env, 'setConfig', { patch: { votes_per_voter: 3, allow_repeat: true } });
    env.clearCache();
    const state = env.get({ action: 'state' }).data;
    assert.equal(state.votes_per_voter, 3);
    assert.equal(state.allow_repeat, true);
  });
});

describe('路由', () => {
  test('壞掉的 JSON 與未知 action', () => {
    const env = makeEnv();
    assert.equal(env.postRaw('{nope').error, 'BAD_JSON');
    assert.equal(env.get({ action: 'nope' }).error, 'VALIDATION');
    assert.equal(env.post({ action: 'nope' }).error, 'VALIDATION');
    assert.equal(env.get({ action: 'ping' }).data.pong, true);
  });
});
