// acesso.js — "portão" do app da loja.
// O app não tem servidor: pedidos, cardápio editado e código de publicação ficam só no
// aparelho da loja. O portão evita que um cliente que tocou no link do pedido caia numa
// tela de loja vazia. Só o celular que já usa o app abre direto; não há PIN.
// Recuperação (celular novo ou dados apagados): abrir /loja/?ativar=loja uma vez.

const CHAVE_DISPOSITIVO = "sonhogelado.dispositivo";
const CHAVES_DE_LOJA = ["sonhogelado.v1", "sonhogelado.publicacao", "impressora.id"];

export function dispositivoEhLoja(storage = globalThis.localStorage) {
  try {
    if (storage.getItem(CHAVE_DISPOSITIVO) === "loja") return true;
    // celular que já usava o app antes do portão existir: continua liberado
    if (CHAVES_DE_LOJA.some((k) => storage.getItem(k) !== null)) {
      storage.setItem(CHAVE_DISPOSITIVO, "loja");
      return true;
    }
  } catch { /* sem storage: trata como cliente */ }
  return false;
}

export function ativarLoja(storage = globalThis.localStorage) {
  try { storage.setItem(CHAVE_DISPOSITIVO, "loja"); return true; } catch { return false; }
}
