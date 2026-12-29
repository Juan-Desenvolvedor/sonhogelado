// nuvem.js — pedidos online em tempo real pelo Firebase (Firestore + login Google).
// Cliente: só CRIA pedidos (status "novo"). Loja: lê, "reivindica" cada pedido numa
// transação (para não processar duas vezes se houver duas janelas abertas) e marca recebido.
import { FIREBASE_CONFIG, EMAIL_LOJA, SDK } from "./firebase-config.js";

const COLECAO = "pedidos";
const SITUACAO = "situacao"; // resposta da loja, sem dados do cliente (ele só consegue ler esta)
const CARDAPIO = ["publico", "cardapio"];
const ESTA_JANELA = Math.random().toString(36).slice(2) + Date.now().toString(36);
let carregando = null;

// Só liga com o e-mail da loja definido: sem ele ninguém lê os pedidos, e o cliente
// acharia que enviou. Até lá o cardápio continua mandando pelo WhatsApp.
export const nuvemConfigurada = () => !!(FIREBASE_CONFIG && FIREBASE_CONFIG.apiKey && FIREBASE_CONFIG.projectId && EMAIL_LOJA);
export const emailLoja = () => EMAIL_LOJA;

function comTempo(promessa, ms, msg) {
  let t;
  const limite = new Promise((_, rej) => { t = setTimeout(() => rej(new Error(msg)), ms); });
  return Promise.race([promessa, limite]).finally(() => clearTimeout(t));
}

/** Carrega o SDK só quando precisa (o cardápio continua leve se a nuvem estiver fora). */
function carregar() {
  if (!carregando) {
    carregando = Promise.all([
      import(`${SDK}/firebase-app.js`),
      import(`${SDK}/firebase-firestore.js`),
      import(`${SDK}/firebase-auth.js`),
    ]).then(([appMod, fs, auth]) => {
      const app = appMod.initializeApp(FIREBASE_CONFIG);
      return { fs, auth, db: fs.getFirestore(app), au: auth.getAuth(app) };
    }).catch((e) => { carregando = null; throw e; });
  }
  return carregando;
}

/** Só os campos que a loja precisa, no formato que sanitizarPedidoCliente aceita. */
export function dadosPublicos(p) {
  return {
    entrega: !!p.entrega,
    pagamento: p.pagamento,
    trocoPara: String(p.trocoPara || ""),
    obs: p.obs || "",
    cliente: {
      nome: p.cliente.nome || "", telefone: p.cliente.telefone || "", endereco: p.cliente.endereco || "",
      bairro: p.cliente.bairro || "", referencia: p.cliente.referencia || "",
    },
    itens: p.itens.map((i) => ({
      tamanhoId: i.tamanhoId || "", nome: i.nome, preco: Number(i.preco) || 0, qtd: i.qtd,
      complementos: [...i.complementos], frutas: [...(i.frutas || [])], caldas: [...(i.caldas || [])],
      adicionais: i.adicionais.map((a) => ({ nome: a.nome, preco: Number(a.preco) || 0 })),
      obs: i.obs || "",
    })),
  };
}

// ---------------- cliente ----------------
/** Envia o pedido; lança erro se demorar ou falhar (o cardápio então usa o WhatsApp). */
export async function enviarPedidoOnline(p, ms = 9000) {
  const { fs, db } = await comTempo(carregar(), ms, "Sem conexão com o servidor de pedidos.");
  const ref = await comTempo(
    fs.addDoc(fs.collection(db, COLECAO), { v: 1, status: "novo", criadoEm: fs.serverTimestamp(), dados: dadosPublicos(p) }),
    ms, "O servidor de pedidos não respondeu.",
  );
  return ref.id;
}

/**
 * Acompanha a resposta da loja. cb("recebido" | "recusado"). aoErro: não dá para acompanhar
 * (ex.: regras antigas no console). Retorna parar().
 */
export async function ouvirSituacao(id, cb, aoErro) {
  const { fs, db } = await carregar();
  return fs.onSnapshot(fs.doc(db, SITUACAO, id), (s) => { if (s.exists()) cb(s.data().status); }, aoErro);
}

// ---------------- loja ----------------
export async function entrarComGoogle() {
  const { auth, au } = await carregar();
  const prov = new auth.GoogleAuthProvider();
  if (EMAIL_LOJA) prov.setCustomParameters({ login_hint: EMAIL_LOJA, prompt: "select_account" });
  const r = await auth.signInWithPopup(au, prov);
  return r.user;
}

export async function sair() {
  const { auth, au } = await carregar();
  await auth.signOut(au);
}

/** cb(usuario|null). Retorna função para parar. */
export async function aoMudarLogin(cb) {
  const { auth, au } = await carregar();
  return auth.onAuthStateChanged(au, cb);
}

export const ehContaDaLoja = (u) => !!u && !!EMAIL_LOJA && u.email?.toLowerCase() === EMAIL_LOJA.toLowerCase();

/**
 * Publica o cardápio para os clientes e os outros aparelhos da loja. Usa transação porque ela
 * falha sem internet; um setDoc ficaria na fila e publicaria mais tarde sem ninguém ver.
 */
export async function gravarCardapio(cardapioPublico, ms = 12000) {
  const { fs, db } = await comTempo(carregar(), ms, "Sem conexão com a internet.");
  const ref = fs.doc(db, ...CARDAPIO);
  try {
    await comTempo(fs.runTransaction(db, async (tx) => {
      tx.set(ref, { v: 1, json: JSON.stringify(cardapioPublico), atualizadoEm: fs.serverTimestamp() });
    }), ms, "Sem conexão com a internet.");
  } catch (e) {
    if (e?.code === "permission-denied") throw new Error("A conta não tem permissão para publicar. Avise o Juan.");
    if (e?.code === "unavailable") throw new Error("Sem conexão com a internet.");
    throw e;
  }
}

/** Abre ou fecha a loja no cardápio publicado, sem mexer no resto. Retorna o cardápio gravado. */
export async function gravarAberto(aberto, ms = 12000) {
  const { fs, db } = await comTempo(carregar(), ms, "Sem conexão com a internet.");
  const ref = fs.doc(db, ...CARDAPIO);
  return comTempo(fs.runTransaction(db, async (tx) => {
    const s = await tx.get(ref);
    if (!s.exists()) throw new Error("Publique o cardápio primeiro.");
    const c = JSON.parse(s.data().json);
    c.loja.aberto = aberto;
    tx.set(ref, { v: 1, json: JSON.stringify(c), atualizadoEm: fs.serverTimestamp() });
    return c;
  }), ms, "Sem conexão com a internet.");
}

/** Escuta o cardápio publicado. cb(cardapio | null se nunca foi publicado). Retorna parar(). */
export async function ouvirCardapio(cb, aoErro) {
  const { fs, db } = await carregar();
  let ultimo;
  return fs.onSnapshot(fs.doc(db, ...CARDAPIO), { includeMetadataChanges: true }, (s) => {
    if (s.metadata.fromCache || s.metadata.hasPendingWrites) return; // só o que o servidor confirmou
    const json = s.exists() ? s.data().json : null;
    if (json === ultimo) return; // só mudou a conexão
    ultimo = json;
    let c;
    try { c = JSON.parse(json); } catch (e) { aoErro?.(e); return; }
    cb(c);
  }, aoErro);
}

/**
 * Escuta pedidos com status "novo". aoChegar({id, dados, criadoEm}) para cada um e aoSair(id)
 * quando ele foi respondido (aqui ou em outro aparelho). Retorna parar().
 */
export async function ouvirPedidosNovos(aoChegar, aoSair, aoErro) {
  const { fs, db } = await carregar();
  const q = fs.query(fs.collection(db, COLECAO), fs.where("status", "==", "novo"));
  return fs.onSnapshot(q, (snap) => {
    snap.docChanges().forEach((ch) => {
      if (ch.type === "added") aoChegar({ id: ch.doc.id, ...ch.doc.data() });
      else if (ch.type === "removed") aoSair(ch.doc.id);
    });
  }, aoErro);
}

/**
 * Responde o pedido ("recebido" ou "recusado") se ainda estiver "novo". Retorna true só para quem
 * ganhou (evita imprimir duas vezes com dois aparelhos abertos). Se a internet cair depois de
 * gravar, a nova tentativa desta mesma janela também ganha, e o pedido não se perde.
 */
export async function reivindicar(id, status) {
  const { fs, db } = await carregar();
  const ref = fs.doc(db, COLECAO, id);
  return fs.runTransaction(db, async (tx) => {
    const s = await tx.get(ref);
    if (!s.exists()) return false;
    const atual = s.data();
    if (atual.status !== "novo") return atual.status === status && atual.janela === ESTA_JANELA;
    tx.update(ref, { status, janela: ESTA_JANELA, recebidoEm: fs.serverTimestamp() });
    return true;
  });
}

/** Mostra a resposta na tela do cliente. Separado de reivindicar: se falhar, o pedido segue. */
export async function avisarCliente(id, status) {
  const { fs, db } = await carregar();
  await fs.setDoc(fs.doc(db, SITUACAO, id), { status, em: fs.serverTimestamp() });
}

/** Guarda o número do pedido da loja no documento (para consulta futura). */
export async function anotarNumero(id, numero) {
  const { fs, db } = await carregar();
  await fs.updateDoc(fs.doc(db, COLECAO, id), { numero });
}
