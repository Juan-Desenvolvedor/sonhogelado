// Auth falso para E2E: o "usuário Google" vem de localStorage['fake.email'].
const ouvintes = new Set();
const usuario = () => {
  const e = localStorage.getItem("fake.logado") === "1" ? localStorage.getItem("fake.email") : null;
  return e ? { email: e } : null;
};
export function getAuth() { return {}; }
export class GoogleAuthProvider { setCustomParameters() {} }
export async function signInWithPopup() {
  localStorage.setItem("fake.logado", "1");
  const u = usuario();
  ouvintes.forEach((cb) => cb(u));
  return { user: u };
}
export async function signOut() { localStorage.removeItem("fake.logado"); ouvintes.forEach((cb) => cb(null)); }
export function onAuthStateChanged(_au, cb) { ouvintes.add(cb); setTimeout(() => cb(usuario()), 0); return () => ouvintes.delete(cb); }
