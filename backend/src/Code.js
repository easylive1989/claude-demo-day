/**
 * Web App 入口。
 * GET  ?action=wall | works | work&id= | state
 * POST body(JSON, Content-Type: text/plain) {action: submit | vote | myvotes | admin, ...}
 */

function doGet(e) {
  const p = (e && e.parameter) || {};
  return respond_(() => {
    switch (p.action) {
      case 'wall': return getWallOrLineup_();
      case 'works': return getWall_();
      case 'work': return getPublicWork_(p.id);
      case 'state': return getPublicState_();
      case 'ping': return { pong: true };
      default: throw new AppError_('VALIDATION', '未知的 action：' + p.action);
    }
  });
}

function doPost(e) {
  let body;
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ ok: false, error: 'BAD_JSON', message: '請求格式錯誤' });
  }
  return respond_(() => {
    switch (body.action) {
      case 'submit': return submitWork_(body);
      case 'vote': return castVote_(body);
      case 'myvotes': return getMyVotes_(body); // 帶 Email，用 POST 才不會出現在網址裡
      case 'admin': return adminAction_(body);
      default: throw new AppError_('VALIDATION', '未知的 action：' + body.action);
    }
  });
}

function respond_(fn) {
  try {
    return json_({ ok: true, data: fn() });
  } catch (err) {
    if (err && err.code) return json_({ ok: false, error: err.code, message: err.message });
    console.error(err && err.stack ? err.stack : err);
    return json_({ ok: false, error: 'INTERNAL', message: '伺服器錯誤：' + (err && err.message ? err.message : err) });
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/**
 * 第一次部署後在編輯器執行一次：建立工作表、寫入預設設定、產生後台密碼（看執行紀錄）。
 */
function setup() {
  Object.keys(SHEETS).forEach((k) => openTable_(SHEETS[k]));
  const table = openTable_(SHEETS.CONFIG);
  const existing = table.all().map((r) => r.key);
  Object.keys(DEFAULT_CONFIG).forEach((key) => {
    if (existing.indexOf(key) < 0) table.append({ key: key, value: DEFAULT_CONFIG[key] });
  });
  CacheService.getScriptCache().removeAll([CACHE_KEYS.config, CACHE_KEYS.works, CACHE_KEYS.lineup]);

  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('ADMIN_PASSWORD')) {
    props.setProperty('ADMIN_PASSWORD', Utilities.getUuid().slice(0, 8));
  }
  console.log('ADMIN_PASSWORD = ' + props.getProperty('ADMIN_PASSWORD'));
}
