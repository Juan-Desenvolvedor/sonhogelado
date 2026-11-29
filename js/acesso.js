// acesso.js — "portão" do app da loja.
// O app não tem servidor: pedidos, cardápio editado e código de publicação ficam só no
// aparelho da loja. Este portão não protege segredo nenhum; ele evita que um cliente que
// tocou no link do pedido caia numa tela de loja vazia e fique confuso. Um aparelho vira
// "da loja" uma vez (automático no celular que já usa o app, ou com o PIN da loja).

const CHAVE_DISPOSITIVO = "sonhogelado.dispositivo";
const CHAVES_DE_LOJA = ["sonhogelado.v1", "sonhogelado.publicacao", "impressora.id"];
const SAL = "sonhogelado:pin:";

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

export function pinValido(pin) {
  return /^\d{4,8}$/.test(String(pin || ""));
}

/** SHA-256 do PIN com sal fixo, em hexadecimal. */
export async function hashPin(pin) {
  const dados = new TextEncoder().encode(SAL + String(pin));
  const h = await crypto.subtle.digest("SHA-256", dados);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function conferirPin(pin, hashEsperado) {
  if (!pinValido(pin) || !/^[0-9a-f]{64}$/.test(hashEsperado || "")) return false;
  return (await hashPin(pin)) === hashEsperado;
}
