// Firestore falso para E2E: documentos em localStorage['fake.fs'] (mesma origem = compartilhado
// entre o cardápio e o app) + BroadcastChannel para avisar as outras páginas em tempo real.
const canal = new BroadcastChannel("fakefs");
const ler = () => JSON.parse(localStorage.getItem("fake.fs") || "{}");
const gravar = (d) => { localStorage.setItem("fake.fs", JSON.stringify(d)); canal.postMessage("mudou"); avisarLocal(); };
const SERVER_TS = { __ts: true };
const resolver = (v) => (v && v.__ts ? Date.now() : v);
const ouvintes = new Set();
function avisarLocal() { ouvintes.forEach((f) => f()); }
canal.onmessage = () => avisarLocal();
// o aviso do canal pode chegar antes de a gravação aparecer nesta página; o evento storage vem depois dela
window.addEventListener("storage", (e) => { if (e.key === "fake.fs") avisarLocal(); });

export function getFirestore() { return {}; }
export function collection(_db, nome) { return { nome }; }
export function serverTimestamp() { return SERVER_TS; }
export async function addDoc(col, dados) {
  if (localStorage.getItem("fake.falhar") === "1") throw new Error("falha simulada");
  const d = ler();
  const id = "doc" + Math.random().toString(36).slice(2, 9);
  d[id] = Object.fromEntries(Object.entries(dados).map(([k, v]) => [k, resolver(v)]));
  d[id].__col = col.nome;
  gravar(d);
  return { id };
}
export function where(campo, op, valor) { return { campo, op, valor }; }
export function query(col, ...conds) { return { col, conds }; }
// a situação usa o mesmo código do pedido: guarda com outra chave
export function doc(_db, col, id) { return { col, id: col === "situacao" ? `situacao/${id}` : id }; }
export async function setDoc(ref, dados) {
  if (localStorage.getItem("fake.semregras") === "1") throw new Error("Missing or insufficient permissions.");
  const d = ler();
  d[ref.id] = { ...Object.fromEntries(Object.entries(dados).map(([k, v]) => [k, resolver(v)])), __col: ref.col };
  gravar(d);
}
export function onSnapshot(q, ...args) {
  const cb = args.find((a) => typeof a === "function");
  if (q.col === "situacao" && localStorage.getItem("fake.semregras") === "1") {
    setTimeout(() => args.filter((a) => typeof a === "function")[1]?.(new Error("Missing or insufficient permissions.")), 0);
    return () => {};
  }
  if (q.id) { // um documento só
    let antes;
    const verificar = () => {
      const d = ler()[q.id];
      const txt = JSON.stringify(d) || "";
      if (txt === antes) return;
      antes = txt;
      cb({ exists: () => !!d, data: () => d, metadata: { fromCache: false, hasPendingWrites: false } });
    };
    ouvintes.add(verificar);
    setTimeout(verificar, 0);
    return () => ouvintes.delete(verificar);
  }
  const vistos = new Set();
  const verificar = () => {
    const d = ler();
    const mudancas = [];
    for (const [id, v] of Object.entries(d)) {
      if (v.__col !== q.col.nome || vistos.has(id)) continue;
      if (!q.conds.every((c) => v[c.campo] === c.valor)) continue;
      vistos.add(id);
      mudancas.push({ type: "added", doc: { id, data: () => v } });
    }
    for (const id of vistos) {
      if (d[id] && q.conds.every((c) => d[id][c.campo] === c.valor)) continue;
      vistos.delete(id);
      mudancas.push({ type: "removed", doc: { id, data: () => d[id] } });
    }
    if (mudancas.length) cb({ docChanges: () => mudancas });
  };
  ouvintes.add(verificar);
  setTimeout(verificar, 0);
  return () => ouvintes.delete(verificar);
}
export async function runTransaction(_db, fn) {
  if (localStorage.getItem("fake.falhar") === "1") throw new Error("falha simulada");
  const d = ler();
  const tx = {
    get: async (ref) => ({ exists: () => !!d[ref.id], data: () => d[ref.id] }),
    update: (ref, patch) => { Object.assign(d[ref.id], Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, resolver(v)]))); },
    set: (ref, dados) => { d[ref.id] = { ...Object.fromEntries(Object.entries(dados).map(([k, v]) => [k, resolver(v)])), __col: ref.col }; },
  };
  const r = await fn(tx);
  gravar(d);
  return r;
}
export async function updateDoc(ref, patch) {
  const d = ler();
  if (d[ref.id]) Object.assign(d[ref.id], patch);
  gravar(d);
}
