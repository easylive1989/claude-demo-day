/**
 * 共用設定：工作表結構與預設活動設定。
 * Apps Script 的所有 .js 檔案共用同一個全域範圍。
 */

const SHEETS = {
  SUBMITTERS: {
    name: 'Submitters',
    headers: ['submitter_id', 'name', 'email', 'created_at'],
  },
  WORKS: {
    name: 'Works',
    headers: [
      // demo_table 已經不用，欄位要留著，刪掉會讓試算表後面的欄位錯位
      'work_id', 'submitter_id', 'title', 'author_name', 'category', 'link_url',
      'status', 'demo_table', 'is_sample', 'bonus', 'submitted_at',
    ],
  },
  VOTES: {
    name: 'Votes',
    headers: ['vote_id', 'work_id', 'voter_id', 'voted_at'],
  },
  CONFIG: {
    name: 'Config',
    headers: ['key', 'value'],
  },
  LUMA: {
    name: 'LumaList',
    headers: ['email', 'name'],
  },
};

/** 活動設定的預設值與型別（Config 工作表缺的 key 會用這裡的值）。 */
const DEFAULT_CONFIG = {
  votes_per_voter: 5,
  allow_repeat: false,
  submission_open: true,
  submission_deadline: '2026-12-30T00:00:00+08:00',
  wall_open: false, // 手動公開；實際是否公開看 isWallOpen_，投票同理
  wall_opens_at: '2026-12-30T19:40:00+08:00',
  wall_auto_open: true, // 到點自動公開；到點後手動關閉就會取消，才關得起來
  voting_open: false,
  voting_opens_at: '2026-12-30T20:00:00+08:00',
  voting_auto_open: true,
  voting_closes_at: '2026-12-30T20:25:00+08:00',
  voting_auto_close: true, // 到點自動關閉；之後手動重新開放就會取消，才開得起來
  voting_ended: false, // 開放時間過後才關閉；用來分辨「還沒開放」和「已結束」
  luma_check: true,
  max_works_per_submitter: 2,
  bonus_votes: 0,
};

const WORK_STATUS = ['published', 'pending', 'hidden'];
const WORK_CATEGORY = ['fireworks', 'game', 'other'];

const LIMITS = {
  title: 60,
  name: 30,
  email: 120,
  url: 500,
};

const CACHE_KEYS = {
  works: 'works_v1',
  lineup: 'lineup_v1',
  config: 'config_v1',
  lock: 'lock_v1',
};
