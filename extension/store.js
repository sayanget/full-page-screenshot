// 截图分片存 IndexedDB，从后台交给预览页；只保留最近几次。
const KEEP = 3;

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('full-page-shot', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('shots', { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

const done = (req) =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

export async function saveShot(shot) {
  const db = await open();
  const store = () => db.transaction('shots', 'readwrite').objectStore('shots');
  await done(store().put(shot));
  const all = await done(store().getAll());
  all.sort((a, b) => b.createdAt - a.createdAt);
  for (const old of all.slice(KEEP)) await done(store().delete(old.id));
  db.close();
}

export async function loadShot(id) {
  const db = await open();
  const shot = await done(db.transaction('shots').objectStore('shots').get(id));
  db.close();
  return shot;
}
