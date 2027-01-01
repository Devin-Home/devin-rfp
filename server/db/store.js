const path = require('path');
const fs = require('fs');

const dataDir = path.join(__dirname, '..', 'data');
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
const FILE = path.join(dataDir, 'trip.json');

function emptyState() {
  return {
    nextIds: { days: 1, events: 1, expenses: 1, images: 1, spots: 1 },
    days: [],
    expenses: [],
    images: [],
    spots: [],
  };
}

function load() {
  if (!fs.existsSync(FILE)) return emptyState();
  try {
    return JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch (e) {
    console.error('trip.json is corrupt, starting fresh:', e.message);
    return emptyState();
  }
}

let state = load();
// Migrate trip.json files saved before the `spots` collection existed.
if (!state.spots) state.spots = [];
if (!state.nextIds.spots) state.nextIds.spots = 1;

function persist() {
  // Write to a temp file then rename, so a crash mid-write can't corrupt trip.json.
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, FILE);
}

// Self-heal: older versions of createEvent/updateEvent persisted before re-sorting,
// so a saved trip.json can have events out of time order. Re-sort on every startup.
if (state.days.some((day) => day.events.length > 1)) {
  state.days.forEach((day) => sortEvents(day));
  persist();
}

// Keep a handful of curated "가볼 곳"/"맛집" spots pointed at the family's chosen
// photos (Pexels), so an already-seeded trip.json picks up the same images the
// frontend showcase rows use, without needing a full re-seed.
const CURATED_SPOT_IMAGES = {
  '왓아룬': 'https://images.pexels.com/photos/35981272/pexels-photo-35981272.jpeg?auto=compress&cs=tinysrgb&w=900',
  '왕궁 & 왓프라깨우': 'https://images.pexels.com/photos/38791407/pexels-photo-38791407.jpeg?auto=compress&cs=tinysrgb&w=900',
  '진리의 성전': 'https://images.pexels.com/photos/4037038/pexels-photo-4037038.jpeg?auto=compress&cs=tinysrgb&w=900',
  '아이콘시암': 'https://images.pexels.com/photos/28560920/pexels-photo-28560920.jpeg?auto=compress&cs=tinysrgb&w=900',
  '카오산 로드': 'https://images.pexels.com/photos/35979665/pexels-photo-35979665.jpeg?auto=compress&cs=tinysrgb&w=900',
  '쿤댕 꾸어이짭 유안': 'https://images.pexels.com/photos/30982066/pexels-photo-30982066.jpeg?auto=compress&cs=tinysrgb&w=800',
  '엠쿼티어 헬릭스 푸드코트': 'https://images.pexels.com/photos/36817184/pexels-photo-36817184.jpeg?auto=compress&cs=tinysrgb&w=800',
  '터미널21 파타야 푸드코트': 'https://images.pexels.com/photos/28381598/pexels-photo-28381598.jpeg?auto=compress&cs=tinysrgb&w=800',
  '뿌펜 파타야': 'https://images.pexels.com/photos/31027042/pexels-photo-31027042.jpeg?auto=compress&cs=tinysrgb&w=800',
};
let curatedImagesChanged = false;
state.spots.forEach((s) => {
  const img = CURATED_SPOT_IMAGES[s.name];
  if (img && s.image !== img) { s.image = img; curatedImagesChanged = true; }
});
if (curatedImagesChanged) persist();

// Fix a bad hotel_map_query value from the original seed data: "The Gems Mining Pool
// Villas Pattaya" has a stray "Mining" that Google can't resolve to a real place, which
// makes any route through that day return ZERO_RESULTS. Same live-data-reconciliation
// pattern as CURATED_SPOT_IMAGES above, keyed by hotel_name.
const HOTEL_MAP_QUERY_FIXES = {
  '더 젬스 풀빌라': 'The Gems Pool Villas Pattaya',
};
let hotelQueryChanged = false;
state.days.forEach((day) => {
  const fixed = HOTEL_MAP_QUERY_FIXES[day.hotel_name];
  if (fixed && day.hotel_map_query !== fixed) { day.hotel_map_query = fixed; hotelQueryChanged = true; }
});
if (hotelQueryChanged) persist();

// Day 2 itinerary change (requested by the family): drop the Grand Palace stop and the
// Khao San Road leg, keeping only Wat Pho + Wat Arun as the day's temple visits, with
// the remaining stops shifted earlier to fill the lighter day. Name-based and
// idempotent — a no-op once applied, and it leaves the day alone if these events have
// since been edited or removed by hand (so it won't re-apply over a deliberate edit).
const DAY2_REMOVE_EVENT_NAMES = ['왕궁 & 왓프라깨우', '보트로 프라아팃 선착장 이동', '카오산 로드 프리마켓'];
const DAY2_TIME_FIXES = {
  '왓포 (와불사원)': '09:30',
  '왓포 전통 마사지': '10:15',
  '타티엔 선착장 → 왓아룬': '11:30',
  '쿤댕 꾸어이짭 유안 점심': '13:00',
  '택시로 호텔 복귀 & 휴식': '15:00',
};
const DAY2_NEW_TITLE = '왓포 & 왓아룬 사원 탐방';
const DAY2_OLD_TITLE = '올드타운 3사원 & 카오산 로드';
let day2Changed = false;
const day2 = state.days.find((d) => d.day_number === 2);
if (day2) {
  const beforeCount = day2.events.length;
  day2.events = day2.events.filter((ev) => !DAY2_REMOVE_EVENT_NAMES.includes(ev.name));
  if (day2.events.length !== beforeCount) day2Changed = true;
  day2.events.forEach((ev) => {
    const t = DAY2_TIME_FIXES[ev.name];
    if (t && ev.time !== t) { ev.time = t; day2Changed = true; }
  });
  if (day2.title === DAY2_OLD_TITLE) { day2.title = DAY2_NEW_TITLE; day2Changed = true; }
  if (day2Changed) sortEvents(day2);
}
if (day2Changed) persist();

// Day 1 outbound flight, reconciled against the family's actual Jin Air ticket
// (LJ001, ICN 17:20 → BKK 21:35). Gathering time stays 2.5h before departure.
// Matches by the event's CURRENT name (including a name this same patch renamed on
// an earlier pass), so it's idempotent and safe to re-run after a partial apply.
let day1Changed = false;
const day1 = state.days.find((d) => d.day_number === 1);
if (day1) {
  const gather = day1.events.find((ev) => ev.name === '인천공항 집결 · 진에어 수속');
  if (gather && gather.time !== '14:50') { gather.time = '14:50'; day1Changed = true; }

  const depart = day1.events.find((ev) => ev.name === '인천(ICN) → 수완나품(BKK) 출발');
  if (depart) {
    if (depart.time !== '17:20') { depart.time = '17:20'; day1Changed = true; }
    const desc = '진에어 LJ001. 비행시간 약 6시간 15분.';
    if (depart.desc !== desc) { depart.desc = desc; day1Changed = true; }
  }

  const arrive = day1.events.find((ev) => ev.name === '수완나품 공항 도착 (현지시각 예상)' || ev.name === '수완나품 공항 도착');
  if (arrive) {
    if (arrive.name !== '수완나품 공항 도착') { arrive.name = '수완나품 공항 도착'; day1Changed = true; }
    if (arrive.time !== '21:35') { arrive.time = '21:35'; day1Changed = true; }
    const desc = '진에어 LJ001, 예약번호 확정.';
    if (arrive.desc !== desc) { arrive.desc = desc; day1Changed = true; }
  }

  if (day1Changed) sortEvents(day1);
}
if (day1Changed) persist();

// Day 9 return flight, reconciled against the same ticket (LJ002, BKK 22:50 → ICN
// 06:05 the next morning). Same idempotent name-matched pattern as Day 1 above.
let day9Changed = false;
const day9 = state.days.find((d) => d.day_number === 9);
if (day9) {
  const boarding = day9.events.find((ev) => ev.name === '진에어 탑승 수속');
  if (boarding) {
    if (boarding.time !== '20:15') { boarding.time = '20:15'; day9Changed = true; }
    if (boarding.desc !== '진에어 LJ002.') { boarding.desc = '진에어 LJ002.'; day9Changed = true; }
  }
  const depart9 = day9.events.find((ev) => ev.name === '수완나품(BKK) → 인천(ICN) 출발');
  if (depart9) {
    if (depart9.time !== '22:50') { depart9.time = '22:50'; day9Changed = true; }
    const desc = '진에어 LJ002. 인천 도착 2/4(목) 06:05 예정.';
    if (depart9.desc !== desc) { depart9.desc = desc; day9Changed = true; }
  }
  if (day9Changed) sortEvents(day9);
}
if (day9Changed) persist();

// Day 1 airport pickup, added from the family's Klook voucher (booking PMJ189130).
// Adds the event only if it isn't already there by name, so this is safe to run on
// every startup without creating duplicates.
const DAY1_PICKUP_EVENT = {
  time: '22:10',
  type: 'activity',
  name: '공항 픽업 (클룩 사전예약)',
  desc: '제1터미널 입국장, Airport Information(AOT) 좌측에서 클룩·TTD Global 피켓 확인.',
  map_query: null,
  link_url: null,
  link_label: null,
  memo: '예약번호: PMJ189130\n차량: 밴 9인승 (최대 탑승 8명 · 수하물 8개, 24인치 표준)\n항공편: LJ1\n무료 대기: 착륙 후 120분 (초과 시 시간당 ฿300)\n미팅 장소: 1터미널 입국장 2층, 4번 게이트 지나 직진 → Airport Information(AOT) 좌측 → 클룩+TTD Global 피켓\n도착지: 더 블레스 호텔 앤 레지던스\n운영업체: TTD Global / +66-2-114-8844 / booking.transport@ttdthailand.com\n취소: 픽업 24시간 전까지 무료',
};
if (day1) {
  const existingPickup = day1.events.find((ev) => ev.name === DAY1_PICKUP_EVENT.name);
  if (!existingPickup) {
    day1.events.push({ id: nextId('events'), sort_order: day1.events.length, ...DAY1_PICKUP_EVENT });
    sortEvents(day1);
    persist();
  } else if (existingPickup.time !== DAY1_PICKUP_EVENT.time) {
    // Pickup time moved later (21:40 → 22:10): 5 minutes after landing didn't leave
    // room for immigration/baggage claim, per the family's feedback.
    existingPickup.time = DAY1_PICKUP_EVENT.time;
    sortEvents(day1);
    persist();
  }

  // Shift the downstream hotel check-in / late-night-snack times to match — they're
  // only touched if they still have their original seed name, so a family member's
  // own edit/rename to either event (e.g. repurposing "호텔 체크인") is left alone.
  let day1DownstreamChanged = false;
  const checkin = day1.events.find((ev) => ev.name === '호텔 체크인');
  if (checkin && checkin.time !== '22:55') { checkin.time = '22:55'; day1DownstreamChanged = true; }
  const snack = day1.events.find((ev) => ev.name === '숙소 인근 야식');
  if (snack && snack.time !== '23:20') { snack.time = '23:20'; day1DownstreamChanged = true; }
  if (day1DownstreamChanged) { sortEvents(day1); persist(); }
}

// Day 9 airport send-off, from the family's Klook voucher (booking SMH648577): the
// hotel pickup is booked for 18:00, right after a slightly-earlier checkout. Renames
// the old generic "수완나품 공항 이동" placeholder into the booked transfer (matching
// either name keeps this idempotent across repeated runs) and retimes checkout.
let day9SendingChanged = false;
if (day9) {
  const checkout = day9.events.find((ev) => ev.name === '호텔 레이트 체크아웃');
  if (checkout && checkout.time !== '17:45') { checkout.time = '17:45'; day9SendingChanged = true; }

  const sending = day9.events.find((ev) => ev.name === '수완나품 공항 이동 (약 45~60분)' || ev.name === '공항 샌딩 (클룩 사전예약)');
  if (sending) {
    if (sending.name !== '공항 샌딩 (클룩 사전예약)') { sending.name = '공항 샌딩 (클룩 사전예약)'; day9SendingChanged = true; }
    if (sending.time !== '18:00') { sending.time = '18:00'; day9SendingChanged = true; }
    const desc = '호텔 앞에서 픽업, 수완나품 공항까지 약 45~60분.';
    if (sending.desc !== desc) { sending.desc = desc; day9SendingChanged = true; }
    const memo = '예약번호: SMH648577\n차량: 밴 9인승 (Toyota Commuter 8pax Van) · 탑승 8명\n출발지: 호텔 뤼 드 시암\n도착지: 수완나품 국제공항(BKK)\n픽업 시간: 2/3(수) 18:00 (현지시간)';
    if (sending.memo !== memo) { sending.memo = memo; day9SendingChanged = true; }
  }
  if (day9SendingChanged) sortEvents(day9);
}
if (day9SendingChanged) persist();

// Shared helper for the inter-city transfer fixes below: finds an event by any of the
// given previous-or-current names and applies the given field updates, only when
// something actually differs (keeps each fix idempotent and cheap to re-run).
function patchEventByNames(day, names, patch) {
  if (!day) return false;
  const ev = day.events.find((e) => names.includes(e.name));
  if (!ev) return false;
  let changed = false;
  Object.keys(patch).forEach((k) => {
    if (ev[k] !== patch[k]) { ev[k] = patch[k]; changed = true; }
  });
  return changed;
}

// Day 4 → Pattaya transfer, from the family's actual van booking (WME-956-0982):
// meeting time is 10:00, not the previously-guessed 10:30.
const day4 = state.days.find((d) => d.day_number === 4);
let day4Changed = false;
if (day4) {
  if (patchEventByNames(day4, ['더 블레스 호텔 체크아웃'], { time: '09:45' })) day4Changed = true;
  if (patchEventByNames(day4, ['방콕 → 파타야 이동 (밴 대절, 약 2시간)', '방콕 → 파타야 이동 (사전예약 밴)'], {
    name: '방콕 → 파타야 이동 (사전예약 밴)',
    time: '10:00',
    desc: '신형밴 9인승, 약 2시간 소요.',
    memo: '예약번호: WME-956-0982\n차량: 신형밴 (최대 9인승) · 편도이동\n출발: The Bless Hotel and Residence (방콕)\n도착: Hotel J Pattaya\n미팅일자: 2027-01-29 10:00\n탑승인원: 성인 8명\n요금: 98,544원 (결제완료)',
  })) day4Changed = true;
  if (day4Changed) sortEvents(day4);
}
if (day4Changed) persist();

// Day 8 → Bangkok transfer, from the other half of the same booking (TEW-015-6413):
// meeting time is 14:00, much later than the previously-guessed 10:30, which pushes
// the rest of the day (hotel check-in, ICONSIAM, dinner) back too.
const day8 = state.days.find((d) => d.day_number === 8);
let day8Changed = false;
if (day8) {
  if (!day8.events.some((ev) => ev.name === '풀빌라 마지막 점심')) {
    day8.events.push({
      id: nextId('events'), time: '12:00', type: 'meal', name: '풀빌라 마지막 점심',
      desc: '그랩 배달 또는 체크아웃 전 간단히.', map_query: null, link_url: null, link_label: null, memo: null,
      sort_order: day8.events.length,
    });
    day8Changed = true;
  }
  if (patchEventByNames(day8, ['더 젬스 풀빌라 체크아웃'], { time: '13:45' })) day8Changed = true;
  if (patchEventByNames(day8, ['파타야 → 방콕 이동 (밴 대절, 약 2시간)', '파타야 → 방콕 이동 (사전예약 밴)'], {
    name: '파타야 → 방콕 이동 (사전예약 밴)',
    time: '14:00',
    desc: '신형밴 9인승, 약 2시간 소요.',
    memo: '예약번호: TEW-015-6413\n차량: 신형밴 (최대 9인승) · 편도이동\n출발: The Gems Pool Villas Pattaya\n도착: Hotel Rue De Siam Bangkok\n미팅일자: 2027-02-02 14:00\n탑승인원: 성인 8명\n요금: 98,544원 (결제완료)',
  })) day8Changed = true;
  if (patchEventByNames(day8, ['호텔 체크인 & 점심', '호텔 체크인'], { name: '호텔 체크인', time: '16:00' })) day8Changed = true;
  if (patchEventByNames(day8, ['아이콘시암 (ICONSIAM)'], { time: '17:00' })) day8Changed = true;
  if (patchEventByNames(day8, ['차이나타운 인근 마사지'], { time: '19:00' })) day8Changed = true;
  if (patchEventByNames(day8, ['야오와랏 차이나타운 야시장 저녁'], { time: '20:30' })) day8Changed = true;
  if (day8Changed) sortEvents(day8);
}
if (day8Changed) persist();



function nextId(kind) {
  const id = state.nextIds[kind];
  state.nextIds[kind] += 1;
  return id;
}

/* ---------------- Days & events ---------------- */

function getDays() {
  return state.days.slice().sort((a, b) => a.sort_order - b.sort_order);
}

function getDay(id) {
  return state.days.find((d) => d.id === Number(id));
}

function createDay(fields) {
  const maxOrder = state.days.reduce((m, d) => Math.max(m, d.sort_order), -1);
  const maxNum = state.days.reduce((m, d) => Math.max(m, d.day_number), 0);
  const day = {
    id: nextId('days'),
    day_number: fields.day_number || maxNum + 1,
    date: fields.date || '',
    title: fields.title || '새 일정',
    city: fields.city || 'bkk',
    icon: fields.icon || 'bag',
    hotel_name: fields.hotel_name || null,
    hotel_addr: fields.hotel_addr || null,
    hotel_note: fields.hotel_note || null,
    hotel_map_query: fields.hotel_map_query || null,
    hotel_website: fields.hotel_website || null,
    sort_order: maxOrder + 1,
    events: [],
  };
  state.days.push(day);
  persist();
  return day;
}

function updateDay(id, fields) {
  const day = getDay(id);
  if (!day) return null;
  const editable = ['day_number', 'date', 'title', 'city', 'icon', 'hotel_name', 'hotel_addr', 'hotel_note', 'hotel_map_query', 'hotel_website'];
  editable.forEach((k) => {
    if (fields[k] !== undefined) day[k] = fields[k];
  });
  persist();
  return day;
}

function deleteDay(id) {
  const idx = state.days.findIndex((d) => d.id === Number(id));
  if (idx === -1) return false;
  const eventIds = new Set(state.days[idx].events.map((e) => e.id));
  state.days.splice(idx, 1);
  state.expenses.forEach((e) => {
    if (e.day_id === Number(id)) e.day_id = null;
    if (eventIds.has(e.event_id)) e.event_id = null;
  });
  state.images.forEach((i) => { if (i.day_id === Number(id)) i.day_id = null; });
  persist();
  return true;
}

function sortEvents(day) {
  day.events.sort((a, b) => (a.time || '').localeCompare(b.time || '') || a.sort_order - b.sort_order);
  return day;
}

function createEvent(dayId, fields) {
  const day = getDay(dayId);
  if (!day) return null;
  const maxOrder = day.events.reduce((m, e) => Math.max(m, e.sort_order), -1);
  const event = {
    id: nextId('events'),
    time: fields.time || '',
    type: fields.type || 'activity',
    name: fields.name || '새 항목',
    desc: fields.desc || '',
    map_query: fields.map_query || null,
    link_url: fields.link_url || null,
    link_label: fields.link_label || null,
    memo: fields.memo || null,
    sort_order: maxOrder + 1,
  };
  day.events.push(event);
  sortEvents(day);
  persist();
  return day;
}

function findEventDay(eventId) {
  return state.days.find((d) => d.events.some((e) => e.id === Number(eventId)));
}

function updateEvent(eventId, fields) {
  const day = findEventDay(eventId);
  if (!day) return null;
  const event = day.events.find((e) => e.id === Number(eventId));
  const editable = ['time', 'type', 'name', 'desc', 'map_query', 'link_url', 'link_label', 'memo'];
  editable.forEach((k) => {
    if (fields[k] !== undefined) event[k] = fields[k];
  });
  sortEvents(day);
  persist();
  return day;
}

function deleteEvent(eventId) {
  const day = findEventDay(eventId);
  if (!day) return null;
  day.events = day.events.filter((e) => e.id !== Number(eventId));
  state.expenses.forEach((e) => { if (e.event_id === Number(eventId)) e.event_id = null; });
  sortEvents(day);
  persist();
  return day;
}

/* ---------------- Expenses ---------------- */

function getExpenses() {
  return state.expenses.slice().sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
}

function getExpenseSummary() {
  const total = state.expenses.reduce((s, e) => s + e.amount_thb, 0);
  const byCategory = {};
  const byPayer = {};
  state.expenses.forEach((e) => {
    byCategory[e.category] = (byCategory[e.category] || 0) + e.amount_thb;
    if (e.payer) byPayer[e.payer] = (byPayer[e.payer] || 0) + e.amount_thb;
  });
  const toSorted = (obj, key) => Object.entries(obj)
    .map(([k, total]) => ({ [key]: k, total }))
    .sort((a, b) => b.total - a.total);
  return { total, byCategory: toSorted(byCategory, 'category'), byPayer: toSorted(byPayer, 'payer') };
}

function createExpense(fields) {
  const expense = {
    id: nextId('expenses'),
    date: fields.date || new Date().toISOString().slice(0, 10),
    day_id: fields.day_id ? Number(fields.day_id) : null,
    event_id: fields.event_id ? Number(fields.event_id) : null,
    category: fields.category || '기타',
    payment_method: fields.payment_method || '카드',
    description: fields.description || '',
    amount_thb: Number(fields.amount_thb) || 0,
    currency: fields.currency === 'krw' ? 'krw' : 'thb',
    amount_krw: fields.currency === 'krw' ? (Number(fields.amount_krw) || 0) : null,
    payer: fields.payer || '',
    memo: fields.memo || null,
    receipt_image: fields.receipt_image || null,
    created_at: new Date().toISOString(),
  };
  state.expenses.push(expense);
  persist();
  return expense;
}

function updateExpense(id, fields) {
  const expense = state.expenses.find((e) => e.id === Number(id));
  if (!expense) return null;
  const editable = ['date', 'category', 'payment_method', 'description', 'payer', 'memo', 'receipt_image'];
  editable.forEach((k) => {
    if (fields[k] !== undefined) expense[k] = fields[k];
  });
  if (fields.day_id !== undefined) expense.day_id = fields.day_id ? Number(fields.day_id) : null;
  if (fields.event_id !== undefined) expense.event_id = fields.event_id ? Number(fields.event_id) : null;
  if (fields.amount_thb !== undefined) expense.amount_thb = Number(fields.amount_thb);
  if (fields.currency !== undefined) expense.currency = fields.currency === 'krw' ? 'krw' : 'thb';
  if (fields.amount_krw !== undefined) expense.amount_krw = expense.currency === 'krw' ? (Number(fields.amount_krw) || 0) : null;
  persist();
  return expense;
}

function deleteExpense(id) {
  const idx = state.expenses.findIndex((e) => e.id === Number(id));
  if (idx === -1) return false;
  state.expenses.splice(idx, 1);
  persist();
  return true;
}

/* ---------------- Images ---------------- */

function getImages() {
  return state.images.slice().sort((a, b) => b.uploaded_at.localeCompare(a.uploaded_at) || b.id - a.id);
}

function createImage(fields) {
  const image = {
    id: nextId('images'),
    day_id: fields.day_id || null,
    filename: fields.filename,
    caption: fields.caption || null,
    uploaded_at: new Date().toISOString(),
  };
  state.images.push(image);
  persist();
  return image;
}

function deleteImage(id) {
  const idx = state.images.findIndex((i) => i.id === Number(id));
  if (idx === -1) return null;
  const [removed] = state.images.splice(idx, 1);
  persist();
  return removed;
}

/* ---------------- Seeding ---------------- */

function seedIfEmpty(seedDays) {
  if (state.days.length > 0) return;
  // Preserve any collections seeded by a different seed*IfEmpty call before this one.
  const preservedSpots = state.spots;
  const preservedNextSpots = state.nextIds.spots;
  state = emptyState();
  state.spots = preservedSpots;
  state.nextIds.spots = preservedNextSpots;
  seedDays.forEach((d, i) => {
    const day = {
      id: nextId('days'),
      day_number: d.day_number,
      date: d.date,
      title: d.title,
      city: d.city,
      icon: d.icon,
      hotel_name: d.hotel_name || null,
      hotel_addr: d.hotel_addr || null,
      hotel_note: d.hotel_note || null,
      hotel_map_query: d.hotel_map_query || null,
      hotel_website: d.hotel_website || null,
      sort_order: i,
      events: d.events.map((e, j) => ({
        id: nextId('events'),
        time: e.time,
        type: e.type,
        name: e.name,
        desc: e.desc || '',
        map_query: e.map_query || null,
        link_url: e.link_url || null,
        link_label: e.link_label || null,
        memo: e.memo || null,
        sort_order: j,
      })),
    };
    state.days.push(day);
  });
  persist();
  console.log('Seeded itinerary with', seedDays.length, 'days.');
}

function seedSpotsIfEmpty(seedSpots) {
  if (state.spots.length > 0) return;
  seedSpots.forEach((s, i) => {
    state.spots.push({
      id: nextId('spots'),
      category: s.category === 'meal' ? 'meal' : 'place',
      day: s.day || null,
      city: s.city || '',
      name: s.name,
      note: s.note || '',
      map_query: s.map || null,
      image: s.image || null,
      tint: s.tint || 'bl-100',
      sort_order: i,
      created_at: new Date().toISOString(),
    });
  });
  persist();
  console.log('Seeded', seedSpots.length, 'spots/meals.');
}

/* ---------------- Spots & meals (user-editable "가볼 곳" / "맛집" lists) ---------------- */

const SPOT_TINTS = ['bl-200', 'bl-100', 'sand', 'bl-300'];

function getSpots() {
  return state.spots.slice().sort((a, b) => a.sort_order - b.sort_order);
}

function createSpot(fields) {
  const maxOrder = state.spots.reduce((m, s) => Math.max(m, s.sort_order), -1);
  const spot = {
    id: nextId('spots'),
    category: fields.category === 'meal' ? 'meal' : 'place',
    day: fields.day ? Number(fields.day) : null,
    city: fields.city || '',
    name: fields.name || '새 장소',
    note: fields.note || '',
    map_query: fields.map_query || null,
    image: fields.image || null,
    tint: SPOT_TINTS[(maxOrder + 1) % SPOT_TINTS.length],
    sort_order: maxOrder + 1,
    created_at: new Date().toISOString(),
  };
  state.spots.push(spot);
  persist();
  return spot;
}

function updateSpot(id, fields) {
  const spot = state.spots.find((s) => s.id === Number(id));
  if (!spot) return null;
  const editable = ['city', 'name', 'note', 'map_query', 'image'];
  editable.forEach((k) => {
    if (fields[k] !== undefined) spot[k] = fields[k];
  });
  if (fields.category !== undefined) spot.category = fields.category === 'meal' ? 'meal' : 'place';
  if (fields.day !== undefined) spot.day = fields.day ? Number(fields.day) : null;
  persist();
  return spot;
}

function deleteSpot(id) {
  const idx = state.spots.findIndex((s) => s.id === Number(id));
  if (idx === -1) return false;
  state.spots.splice(idx, 1);
  persist();
  return true;
}

module.exports = {
  getDays, getDay, createDay, updateDay, deleteDay,
  createEvent, updateEvent, deleteEvent,
  getExpenses, getExpenseSummary, createExpense, updateExpense, deleteExpense,
  getImages, createImage, deleteImage,
  getSpots, createSpot, updateSpot, deleteSpot,
  seedIfEmpty, seedSpotsIfEmpty,
};
