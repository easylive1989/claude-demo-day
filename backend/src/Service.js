/**
 * 業務邏輯：投稿、投票、狀態、管理後台。
 */

class AppError_ extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function now_() {
  return new Date();
}

function newId_(prefix) {
  return prefix + '_' + Utilities.getUuid().replace(/-/g, '').slice(0, 12);
}

// 投稿頁會自動重試，所以不必在後端久等（同時執行數也有上限）
const SUBMIT_LOCK_MS = 8000;
const LOCK_STUCK_SECONDS = 10; // 平常一兩秒就放開，超過就當作卡住

/** 記下誰從什麼時候開始佔著鎖，給後台判斷有沒有卡住。記錄失敗不影響寫入。 */
function noteLock_(what) {
  try {
    const cache = CacheService.getScriptCache();
    if (what) cache.put(CACHE_KEYS.lock, JSON.stringify({ what: what, since: now_().getTime() }), 900);
    else cache.remove(CACHE_KEYS.lock);
  } catch (err) { console.warn('noteLock_: ' + err); }
}

/**
 * 寫入是否卡住。只看快取和鎖、不碰試算表，試算表沒回應時才查得到。
 * 被強制終止的執行來不及清掉紀錄，所以超過時間時要試拿一次鎖，確定真的還被佔著。
 */
function lockStatus_() {
  const raw = CacheService.getScriptCache().get(CACHE_KEYS.lock);
  if (!raw) return { stuck: false };
  const held = JSON.parse(raw);
  const seconds = Math.round((now_().getTime() - held.since) / 1000);
  if (seconds < LOCK_STUCK_SECONDS) return { stuck: false };
  const lock = LockService.getScriptLock();
  if (lock.tryLock(1)) {
    noteLock_(null);
    lock.releaseLock();
    return { stuck: false };
  }
  return { stuck: true, seconds: seconds, what: held.what, since: new Date(held.since).toISOString() };
}

function withLock_(what, fn, waitMs) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(waitMs || 25000)) {
    throw new AppError_('BUSY', '系統忙碌中，請稍後再試一次');
  }
  noteLock_(what);
  try {
    return fn();
  } finally {
    noteLock_(null);
    lock.releaseLock();
  }
}

// ---------- 設定 ----------

function readConfig_() {
  const cache = CacheService.getScriptCache();
  const cached = cache.get(CACHE_KEYS.config);
  if (cached) return JSON.parse(cached);

  const stored = {};
  openTable_(SHEETS.CONFIG).all().forEach((r) => { stored[r.key] = r.value; });
  const config = {};
  Object.keys(DEFAULT_CONFIG).forEach((key) => {
    config[key] = key in stored && stored[key] !== ''
      ? coerceConfig_(key, stored[key])
      : DEFAULT_CONFIG[key];
  });
  cache.put(CACHE_KEYS.config, JSON.stringify(config), 60);
  return config;
}

function coerceConfig_(key, value) {
  const def = DEFAULT_CONFIG[key];
  if (typeof def === 'boolean') return toBool_(value);
  if (typeof def === 'number') {
    const n = Number(value);
    if (!Number.isFinite(n)) throw new AppError_('VALIDATION', key + ' 必須是數字');
    return n;
  }
  return String(value);
}

function writeConfig_(patch) {
  const table = openTable_(SHEETS.CONFIG);
  const rows = table.all();
  Object.keys(patch).forEach((key) => {
    if (!(key in DEFAULT_CONFIG)) throw new AppError_('VALIDATION', '未知的設定：' + key);
    const value = coerceConfig_(key, patch[key]);
    const row = rows.find((r) => r.key === key);
    if (row) table.update(row._row, { value: value });
    else table.append({ key: key, value: value });
  });
  CacheService.getScriptCache().remove(CACHE_KEYS.config);
}

function isSubmissionOpen_(config) {
  if (!config.submission_open) return false;
  if (config.submission_deadline) {
    const deadline = new Date(config.submission_deadline);
    if (!isNaN(deadline.getTime()) && now_() >= deadline) return false;
  }
  return true;
}

function isWallOpen_(config) {
  return config.wall_open || (config.wall_auto_open && now_() >= new Date(config.wall_opens_at));
}

function isVotingEnded_(config) {
  return !isVotingOpen_(config) && (config.voting_ended || isVotingPastClose_(config));
}

function isVotingPastClose_(config) {
  return config.voting_auto_close && now_() >= new Date(config.voting_closes_at);
}

function isVotingOpen_(config) {
  if (isVotingPastClose_(config)) return false;
  return config.voting_open || (config.voting_auto_open && now_() >= new Date(config.voting_opens_at));
}

// ---------- 作品 ----------

function readWorks_() {
  return openTable_(SHEETS.WORKS).all().map((w) => Object.assign(w, {
    is_sample: toBool_(w.is_sample),
    bonus: toBool_(w.bonus),
    demo_table: String(w.demo_table || ''),
  }));
}

function publicWork_(w) {
  return {
    work_id: w.work_id,
    title: w.title,
    author_name: w.author_name,
    category: w.category,
    link_url: w.link_url,
    demo_table: w.demo_table,
    is_sample: w.is_sample,
    bonus: w.bonus,
    submitted_at: w.submitted_at,
  };
}

function listPublicWorks_() {
  const cache = CacheService.getScriptCache();
  const cached = cache.get(CACHE_KEYS.works);
  if (cached) return JSON.parse(cached);
  const works = readWorks_()
    .filter((w) => w.status === 'published')
    .sort((a, b) => String(a.submitted_at).localeCompare(String(b.submitted_at)))
    .map(publicWork_);
  cache.put(CACHE_KEYS.works, JSON.stringify(works), 30);
  return works;
}

/** 作品牆：未公開時不給清單。單件作品（投稿者手上的連結與 QR Code）不受影響。 */
function getWall_() {
  if (!isWallOpen_(readConfig_())) throw new AppError_('WALL_CLOSED', '作品牆還沒公開');
  return listPublicWorks_();
}

/**
 * 作品牆頁面用。未公開時只給投稿名單：名稱、作者、類型，含待審、不含「不通過」。
 * 公開後，待審的另外放在 pending，讓投稿者知道有收到。
 * 名單都不給作品編號與網址，沒辦法從這裡打開作品。
 */
function getWallOrLineup_() {
  return isWallOpen_(readConfig_())
    ? { open: true, works: listPublicWorks_(), pending: listLineup_().filter((w) => w.pending).map(lineupEntry_) }
    : { open: false, lineup: listLineup_().map(lineupEntry_) };
}

function lineupEntry_(w) {
  return { title: w.title, author_name: w.author_name, category: w.category };
}

function listLineup_() {
  const cache = CacheService.getScriptCache();
  const cached = cache.get(CACHE_KEYS.lineup);
  if (cached) return JSON.parse(cached);
  const lineup = readWorks_()
    .filter((w) => w.status !== 'hidden' && !w.is_sample)
    .sort((a, b) => String(a.submitted_at).localeCompare(String(b.submitted_at)))
    .map((w) => Object.assign(lineupEntry_(w), { pending: w.status === 'pending' }));
  cache.put(CACHE_KEYS.lineup, JSON.stringify(lineup), 30);
  return lineup;
}

function invalidateWorks_() {
  CacheService.getScriptCache().removeAll([CACHE_KEYS.works, CACHE_KEYS.lineup]);
}

function getPublicWork_(workId) {
  const work = listPublicWorks_().find((w) => w.work_id === workId);
  if (work) return work;
  // 投稿者手上已經有 QR Code，待審或不通過時要說明原因，不要只說找不到
  const own = readWorks_().find((w) => w.work_id === workId);
  if (own && own.status === 'pending') {
    throw new AppError_('WORK_PENDING', '這件作品還在審核，通過後就能試玩。');
  }
  if (own && own.status === 'hidden') {
    throw new AppError_('WORK_REJECTED', '這件作品沒有通過審核。如果是你的作品，投稿截止前可以重新投稿。');
  }
  throw new AppError_('NOT_FOUND', '找不到這件作品');
}

// ---------- 驗證 ----------

function requireText_(value, label, max) {
  const text = String(value == null ? '' : value).trim();
  if (!text) throw new AppError_('VALIDATION', '請填寫' + label);
  if (text.length > max) throw new AppError_('VALIDATION', label + '最多 ' + max + ' 個字');
  return text;
}

function requireUrl_(value) {
  const url = requireText_(value, '作品連結', LIMITS.url);
  if (!/^https?:\/\/[^\s/?#]+\.[^\s/?#]+[^\s]*$/i.test(url)) {
    throw new AppError_('VALIDATION', '作品連結格式不正確，請貼上 http(s):// 開頭的網址');
  }
  return url;
}

function requireEmail_(value) {
  const email = requireText_(value, 'Email', LIMITS.email).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new AppError_('VALIDATION', 'Email 格式不正確');
  }
  return email;
}

function optionalCategory_(value) {
  const c = String(value || 'other');
  return WORK_CATEGORY.indexOf(c) >= 0 ? c : 'other';
}

// ---------- 投稿 ----------

function requireSubmitId_(value) {
  const id = String(value || '');
  if (!/^[0-9a-f]{12}$/.test(id)) throw new AppError_('VALIDATION', '投稿編號無效，請重新整理頁面');
  return id;
}

function submitWork_(body) {
  const title = requireText_(body.title, '作品名稱', LIMITS.title);
  const name = requireText_(body.name, '姓名／暱稱', LIMITS.name);
  const email = requireEmail_(body.email);
  const linkUrl = requireUrl_(body.link_url);
  const category = optionalCategory_(body.category);

  const workId = body.submit_id ? 'w_' + requireSubmitId_(body.submit_id) : newId_('w');
  const result = (w) => ({ work_id: w.work_id, title: w.title, link_url: w.link_url });

  // 試算表偶爾會慢到好幾分鐘，所以能先查的都在鎖外查完，不要讓一個人卡住所有人
  const config = readConfig_();
  const submitters = openTable_(SHEETS.SUBMITTERS);
  const works = openTable_(SHEETS.WORKS);
  const findSubmitter = () => submitters.all().find((s) => String(s.email).toLowerCase() === email);
  let submitter = findSubmitter();

  /** 前端重送同一個編號時，回傳已經寫入的那件，不再寫一次。 */
  const findLanded = (rows) => {
    const landed = rows.find((w) => w.work_id === workId);
    if (landed && (!submitter || landed.submitter_id !== submitter.submitter_id)) {
      throw new AppError_('VALIDATION', '投稿編號無效，請重新整理頁面');
    }
    return landed;
  };

  if (!isSubmissionOpen_(config)) {
    const landed = body.submit_id && findLanded(works.all());
    if (landed) return result(landed);
    throw new AppError_('SUBMISSION_CLOSED', '投稿已截止');
  }
  requireRegistered_(email, config, '投稿');

  return withLock_('投稿', () => {
    if (!submitter) submitter = findSubmitter(); // 等鎖的時候，同一人可能剛好寫入了
    const rows = works.all();
    const landed = findLanded(rows);
    if (landed) return result(landed);

    if (!submitter) {
      submitter = { submitter_id: newId_('s'), name: name, email: email, created_at: now_().toISOString() };
      submitters.append(submitter);
    }
    // 審核不通過的不佔件數，投稿者改好可以重投
    const count = rows.filter((w) => w.submitter_id === submitter.submitter_id && w.status !== 'hidden').length;
    if (count >= config.max_works_per_submitter) {
      throw new AppError_('LIMIT_REACHED', '每人最多投稿 ' + config.max_works_per_submitter + ' 件作品，你已達上限');
    }

    const work = {
      work_id: workId,
      submitter_id: submitter.submitter_id,
      title: title,
      author_name: name,
      category: category,
      link_url: linkUrl,
      status: 'pending', // 後台審核通過才會上作品牆
      demo_table: '',
      is_sample: false,
      bonus: category === 'fireworks',
      submitted_at: now_().toISOString(),
    };
    works.append(work);
    SpreadsheetApp.flush(); // 放鎖前確定寫進去，下一個人才讀得到
    invalidateWorks_();
    return result(work);
  }, SUBMIT_LOCK_MS);
}

// ---------- 投票 ----------

/**
 * 投票者的識別：用 Email 算出固定代碼，換手機或瀏覽器都是同一個人。
 * 試算表只存代碼，不直接寫出誰投給誰。
 */
function voterKey_(email) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, email, Utilities.Charset.UTF_8);
  return 'm_' + bytes.map((b) => ((b + 256) % 256).toString(16).padStart(2, '0')).join('').slice(0, 32);
}

function requireVoterEmail_(body) {
  if (!body.email) throw new AppError_('EMAIL_REQUIRED', '投票要先輸入 Luma 報名的 Email，請重新整理頁面');
  return requireEmail_(body.email);
}

/** luma_check 開啟時，Email 要在報名名單裡才能投稿或投票。 */
function requireRegistered_(email, config, what) {
  if (!config.luma_check) return;
  const registered = openTable_(SHEETS.LUMA).all()
    .some((r) => String(r.email).trim().toLowerCase() === email);
  if (!registered) {
    throw new AppError_('NOT_REGISTERED', '這個 Email 不在 Luma 報名名單中，僅限已報名者' + what);
  }
}

function requireVoteId_(value) {
  const id = String(value || '');
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(id)) throw new AppError_('VALIDATION', '投票編號無效，請重新整理頁面');
  return id;
}

function votesOf_(voterId, votes) {
  return votes.filter((v) => v.voter_id === voterId).map((v) => v.work_id);
}

/** 回傳給前端的「我的投票」：作品與對應的投票編號一一對齊。 */
function myVotesFrom_(voterId, effective, config) {
  const mine = effective.filter((v) => v.voter_id === voterId);
  return {
    voted: mine.map((v) => v.work_id),
    vote_ids: mine.map((v) => v.vote_id),
    remaining: Math.max(0, config.votes_per_voter - mine.length),
  };
}

/**
 * 依寫入順序套用投票規則，回傳「有效票」。
 * 投票檢查不排隊，同一人同時送出的票可能都被寫入；這裡保證：
 * - 同一個投票編號（前端重送）只算一次
 * - 每人只算最早的 votes_per_voter 票
 * - allow_repeat 關閉時同一作品只算一次
 */
function effectiveVotes_(rows, config) {
  const perVoter = {};
  const seen = {};
  return rows.filter((v) => {
    if (v.vote_id && seen[v.vote_id]) return false;
    seen[v.vote_id] = true;
    const mine = perVoter[v.voter_id] || (perVoter[v.voter_id] = []);
    if (mine.length >= config.votes_per_voter) return false;
    if (!config.allow_repeat && mine.indexOf(v.work_id) >= 0) return false;
    mine.push(v.work_id);
    return true;
  });
}

function readEffectiveVotes_(config) {
  return effectiveVotes_(openTable_(SHEETS.VOTES).all(), config);
}

/** 查自己投了哪些，也用來在第一次投票前確認 Email 有沒有報名。 */
function getMyVotes_(body) {
  const email = requireVoterEmail_(body);
  const voterId = voterKey_(email);
  const config = readConfig_();
  requireRegistered_(email, config, '投票');
  return myVotesFrom_(voterId, readEffectiveVotes_(config), config);
}

/**
 * 投一票。前端會先產生 vote_id 再送出，回應遺失而重送時，
 * 後端認得同一個編號，直接回成功、不會再寫一次（idempotent）。
 */
function castVote_(body) {
  const email = requireVoterEmail_(body);
  const voterId = voterKey_(email);
  const workId = String(body.work_id || '');
  const voteId = body.vote_id ? requireVoteId_(body.vote_id) : newId_('v');
  const config = readConfig_();

  // 讀取與檢查都在鎖外平行進行；同一人同時送出而多寫的票，由 effectiveVotes_ 在算票時排除
  const table = openTable_(SHEETS.VOTES);
  const rows = table.all();
  const existing = rows.filter((v) => v.vote_id === voteId)[0];
  if (existing) {
    if (existing.voter_id !== voterId) throw new AppError_('VALIDATION', '投票編號無效，請重新整理頁面');
    return myVotesFrom_(voterId, effectiveVotes_(rows, config), config);
  }

  if (!isVotingOpen_(config)) throw new AppError_('VOTING_CLOSED', '投票目前沒有開放');
  // 投過票的人已經檢查過，不用每票都重讀名單
  if (!rows.some((v) => v.voter_id === voterId)) requireRegistered_(email, config, '投票');
  const work = getPublicWork_(workId);
  if (work.is_sample) throw new AppError_('VALIDATION', '範例作品不參加投票');

  const voted = votesOf_(voterId, effectiveVotes_(rows, config));
  if (voted.length >= config.votes_per_voter) {
    throw new AppError_('NO_VOTES_LEFT', '你的 ' + config.votes_per_voter + ' 票都投完了');
  }
  if (!config.allow_repeat && voted.indexOf(workId) >= 0) {
    throw new AppError_('ALREADY_VOTED', '你已經投過這件作品了');
  }
  const row = { vote_id: voteId, work_id: workId, voter_id: voterId, voted_at: now_().toISOString() };
  // 試算表同時 appendRow 會互相覆蓋，所以只有「寫入一列」這一步要排隊，並在放鎖前 flush
  withLock_('投票', () => {
    table.append(row);
    SpreadsheetApp.flush();
  });
  rows.push(row);
  return myVotesFrom_(voterId, effectiveVotes_(rows, config), config);
}

// ---------- 排名與狀態 ----------

function computeRanking_(config, effective) {
  const counts = {};
  (effective || readEffectiveVotes_(config)).forEach((v) => {
    counts[v.work_id] = (counts[v.work_id] || 0) + 1;
  });
  const rows = readWorks_()
    .filter((w) => w.status === 'published' && !w.is_sample)
    .map((w) => {
      const votes = counts[w.work_id] || 0;
      return Object.assign(publicWork_(w), {
        votes: votes,
        score: votes + (w.bonus ? config.bonus_votes : 0),
      });
    })
    .sort((a, b) => b.score - a.score || b.votes - a.votes ||
      String(a.submitted_at).localeCompare(String(b.submitted_at)));
  let rank = 0;
  let prevScore = null;
  rows.forEach((r, i) => {
    if (r.score !== prevScore) { rank = i + 1; prevScore = r.score; }
    r.rank = rank;
  });
  return rows;
}

function getPublicState_() {
  const config = readConfig_();
  return {
    submission_open: isSubmissionOpen_(config),
    submission_deadline: config.submission_deadline,
    wall_open: isWallOpen_(config),
    wall_opens_at: config.wall_auto_open ? config.wall_opens_at : '',
    voting_open: isVotingOpen_(config),
    voting_opens_at: config.voting_auto_open ? config.voting_opens_at : '',
    voting_ended: isVotingEnded_(config),
    votes_per_voter: config.votes_per_voter,
    allow_repeat: config.allow_repeat,
    server_time: now_().toISOString(),
  };
}

// ---------- 管理後台 ----------

function checkAdmin_(password) {
  const expected = PropertiesService.getScriptProperties().getProperty('ADMIN_PASSWORD');
  if (!expected) throw new AppError_('UNAUTHORIZED', '尚未設定後台密碼（請先執行 setup）');
  if (String(password || '') !== expected) throw new AppError_('UNAUTHORIZED', '密碼錯誤');
}

function adminOverview_() {
  const config = readConfig_();
  const submitters = {};
  openTable_(SHEETS.SUBMITTERS).all().forEach((s) => { submitters[s.submitter_id] = s; });
  const raw = openTable_(SHEETS.VOTES).all();
  const votes = effectiveVotes_(raw, config);
  const ranking = {};
  computeRanking_(config, votes).forEach((r) => { ranking[r.work_id] = r; });
  const counts = {};
  votes.forEach((v) => { counts[v.work_id] = (counts[v.work_id] || 0) + 1; });

  const works = readWorks_().map((w) => Object.assign(publicWork_(w), {
    status: w.status,
    email: (submitters[w.submitter_id] || {}).email || '',
    votes: counts[w.work_id] || 0,
    rank: ranking[w.work_id] ? ranking[w.work_id].rank : null,
  }));
  const voters = {};
  votes.forEach((v) => { voters[v.voter_id] = true; });

  return {
    config: Object.assign({}, config, {
      wall_open: isWallOpen_(config), voting_open: isVotingOpen_(config), voting_ended: isVotingEnded_(config),
    }),
    submission_open_effective: isSubmissionOpen_(config),
    works: works,
    stats: {
      works: works.length,
      published: works.filter((w) => w.status === 'published').length,
      pending: works.filter((w) => w.status === 'pending').length,
      votes: votes.length,
      votes_ignored: raw.length - votes.length,
      voters: Object.keys(voters).length,
      luma: openTable_(SHEETS.LUMA).all().length,
    },
    server_time: now_().toISOString(),
  };
}

function adminUpdateWork_(body) {
  const patch = body.patch || {};
  const clean = {};
  if ('status' in patch) {
    if (WORK_STATUS.indexOf(patch.status) < 0) throw new AppError_('VALIDATION', '狀態無效');
    clean.status = patch.status;
  }
  if ('demo_table' in patch) {
    const t = String(patch.demo_table || '').trim();
    if (t.length > LIMITS.demo_table) throw new AppError_('VALIDATION', 'Demo 桌號太長');
    clean.demo_table = t;
  }
  if ('title' in patch) clean.title = requireText_(patch.title, '作品名稱', LIMITS.title);
  if ('author_name' in patch) clean.author_name = requireText_(patch.author_name, '姓名／暱稱', LIMITS.name);
  if ('link_url' in patch) clean.link_url = requireUrl_(patch.link_url);
  if ('category' in patch) clean.category = optionalCategory_(patch.category);
  if ('is_sample' in patch) clean.is_sample = toBool_(patch.is_sample);
  if ('bonus' in patch) clean.bonus = toBool_(patch.bonus);

  const table = openTable_(SHEETS.WORKS);
  return withLock_('修改作品', () => {
    const row = table.all().find((w) => w.work_id === body.work_id);
    if (!row) throw new AppError_('NOT_FOUND', '找不到這件作品');
    table.update(row._row, clean);
    SpreadsheetApp.flush();
    invalidateWorks_();
    return { work_id: body.work_id };
  });
}

/** 工作人員直接新增作品（例如範例煙火），不檢查報名與件數，也不用審核。 */
function adminAddWork_(body) {
  const work = {
    work_id: newId_('w'),
    submitter_id: 'staff',
    title: requireText_(body.title, '作品名稱', LIMITS.title),
    author_name: requireText_(body.author_name, '姓名／暱稱', LIMITS.name),
    category: optionalCategory_(body.category),
    link_url: requireUrl_(body.link_url),
    status: 'published',
    demo_table: String(body.demo_table || '').trim().slice(0, LIMITS.demo_table),
    is_sample: toBool_(body.is_sample),
    bonus: false,
    submitted_at: now_().toISOString(),
  };
  const table = openTable_(SHEETS.WORKS);
  return withLock_('新增作品', () => {
    table.append(work);
    SpreadsheetApp.flush();
    invalidateWorks_();
    return { work_id: work.work_id };
  });
}

function adminImportLuma_(body) {
  const seen = {};
  const rows = [];
  (body.entries || []).forEach((e) => {
    const email = String(e.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || seen[email]) return;
    seen[email] = true;
    rows.push({ email: email, name: String(e.name || '').trim().slice(0, 60) });
  });
  const table = openTable_(SHEETS.LUMA);
  return withLock_('匯入名單', () => {
    table.replaceAll(rows);
    SpreadsheetApp.flush();
    return { count: rows.length };
  });
}

/**
 * 作品牆與投票到點會自動開。到點後才手動關閉，要一起取消自動開放，否則關不起來；
 * 到點前關閉（例如活動前測試）不影響排程。改了時間就重新啟用。
 * 投票到點也會自動關；之後才手動重新開放，要取消自動關閉。
 */
function withSchedule_(patch) {
  const config = readConfig_();
  const next = Object.assign({}, patch);
  const time = (v) => new Date(v).getTime();
  [['wall', '作品牆公開時間'], ['voting', '投票開放時間']].forEach(([name, label]) => {
    const at = name + '_opens_at';
    if (at in patch) {
      if (isNaN(time(patch[at]))) throw new AppError_('VALIDATION', label + '格式不正確');
      if (time(patch[at]) !== time(config[at])) {
        next[name + '_auto_open'] = true;
        if (name === 'voting') next.voting_ended = false;
      }
    }
    if ((name + '_open') in patch && !toBool_(patch[name + '_open']) && now_() >= new Date(config[at])) {
      next[name + '_auto_open'] = false;
    }
  });
  if ('voting_closes_at' in patch) {
    if (isNaN(time(patch.voting_closes_at))) throw new AppError_('VALIDATION', '投票關閉時間格式不正確');
    if (time(patch.voting_closes_at) !== time(config.voting_closes_at)) next.voting_auto_close = true;
  }
  if ('voting_opens_at' in patch || 'voting_closes_at' in patch) {
    const merged = Object.assign({}, config, patch);
    if (time(merged.voting_closes_at) <= time(merged.voting_opens_at)) {
      throw new AppError_('VALIDATION', '投票關閉時間要晚於開放時間');
    }
  }
  if ('voting_open' in patch) {
    if (toBool_(patch.voting_open)) {
      next.voting_ended = false;
      if (now_() >= new Date(config.voting_closes_at)) next.voting_auto_close = false;
    }
    else if (isVotingOpen_(config)) next.voting_ended = now_() >= new Date(config.voting_opens_at);
  }
  return next;
}

function adminAction_(body) {
  checkAdmin_(body.password);
  switch (body.op) {
    case 'overview': return adminOverview_();
    case 'updateWork': return adminUpdateWork_(body);
    case 'addWork': return adminAddWork_(body);
    case 'setConfig':
      writeConfig_(withSchedule_(body.patch || {}));
      return adminOverview_();
    case 'lockStatus': return lockStatus_();
    case 'importLuma': return adminImportLuma_(body);
    default: throw new AppError_('VALIDATION', '未知的操作：' + body.op);
  }
}
