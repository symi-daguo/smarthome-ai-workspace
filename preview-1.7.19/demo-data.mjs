// 演示数据：经公开 API 创建 3 位上海客户（含房屋坐标）并把门店城市设为上海
const BASE = 'http://127.0.0.1:5173/api';
const PHONE = '13700001234';
const PASSWORD = process.env.SEED_ADMIN_PASSWORD;

const people = [
  { name: '王建国', phone: '13700002001', community: '衡山路 890 弄', address: '衡山路 890 弄 12 号 501', lng: 121.4737, lat: 31.2304 },
  { name: '李秀兰', phone: '13700002002', community: '复兴西路 62 号', address: '复兴西路 62 号 3 号楼 202', lng: 121.4812, lat: 31.2249 },
  { name: '张伟', phone: '13700002003', community: '南京西路 1266 号', address: '南京西路 1266 号 A 座 1801', lng: 121.4623, lat: 31.2371 },
];

async function call(method, path, body, token) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, json };
}

const login = await call('POST', '/auth/login', { phone: PHONE, password: PASSWORD, agreedTerms: true });
if (login.status !== 201) throw new Error(`login ${login.status} ${JSON.stringify(login.json)}`);
const token = login.json.token;
console.log(`login=201 token_len=${token.length}`);

for (const p of people) {
  let created = await call('POST', '/customers', {
    name: p.name,
    phone: p.phone,
    community: p.community,
    address: p.address,
    city: '上海',
    house: { name: `${p.name}的家`, community: p.community, address: p.address, area: '128', houseType: '三室两厅' },
  }, token);
  if (created.status === 409) {
    const list = await call('GET', '/customers', null, token);
    const found = (list.json.items || list.json).find((c) => c.phone === p.phone);
    created = { status: 200, json: found };
  }
  if (created.status !== 201 && created.status !== 200) throw new Error(`create ${p.name} ${created.status} ${JSON.stringify(created.json)}`);
  const customer = created.json;
  const houseId = customer.houses[0].id;
  const loc = await call('PUT', `/customers/${customer.id}/houses/${houseId}/location`, {
    longitude: p.lng, latitude: p.lat, coordinateSystem: 'WGS84',
  }, token);
  console.log(`${p.name} customer=${customer.id} house=${houseId} location=${loc.status} ${JSON.stringify(loc.json)}`);
}

const city = await call('PUT', '/map/city', {
  adcode: '310000', name: '上海', longitude: 121.4737, latitude: 31.2304, coordinateSystem: 'WGS84',
}, token);
console.log(`city=${city.status} ${JSON.stringify(city.json)}`);

const mapList = await call('GET', '/map/customers', null, token);
console.log(`map/customers=${mapList.status} located=${mapList.json.located} unlocated=${mapList.json.unlocated}`);
