// pix.js — gera o "Pix copia e cola" (BR Code estático, padrão EMV do Banco Central).

/** CRC16-CCITT (polinômio 0x1021, valor inicial 0xFFFF), usado no campo 63 do BR Code. */
export function crc16(texto) {
  let crc = 0xffff;
  for (const ch of texto) {
    crc ^= ch.charCodeAt(0) << 8;
    for (let i = 0; i < 8; i++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

/** Remove acentos e caracteres fora de A–Z 0–9 espaço (exigência dos campos de nome/cidade). */
export function limparTexto(t, max) {
  return t.normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9 ]/g, "").replace(/ +/g, " ").trim().toUpperCase().slice(0, max);
}

/**
 * Normaliza a chave Pix:
 * - e-mail e chave aleatória (UUID) ficam como estão
 * - CPF (11 dígitos válidos) e CNPJ (14) ficam só com números
 * - telefone vira +55DDDNUMERO
 */
export function normalizarChave(chave) {
  const c = chave.trim();
  if (c.includes("@")) return c.toLowerCase();
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(c)) return c.toLowerCase();
  const d = c.replace(/\D/g, "");
  if (c.startsWith("+")) return "+" + d;
  if (d.length === 14) return d;               // CNPJ
  if (d.length === 11 && cpfValido(d)) return d; // CPF
  if (d.length === 10 || d.length === 11) return "+55" + d; // telefone com DDD
  if (d.length === 13 && d.startsWith("55")) return "+" + d;
  return c;
}

export function cpfValido(d) {
  if (!/^\d{11}$/.test(d) || /^(\d)\1{10}$/.test(d)) return false;
  const n = [...d].map(Number);
  const dig = (k) => {
    const s = n.slice(0, k).reduce((acc, v, i) => acc + v * (k + 1 - i), 0);
    return ((s * 10) % 11) % 10;
  };
  return dig(9) === n[9] && dig(10) === n[10];
}

const campo = (id, valor) => id + String(valor.length).padStart(2, "0") + valor;

/**
 * Monta o BR Code. `valor` em reais (número) — se 0/indefinido, o pagador digita o valor.
 * `txid` só aceita letras e números (até 25); "***" = sem identificador.
 */
export function gerarPix({ chave, nome, cidade, valor, txid = "***" }) {
  const conta = campo("00", "br.gov.bcb.pix") + campo("01", normalizarChave(chave));
  const id = txid === "***" ? "***" : (txid.replace(/[^A-Za-z0-9]/g, "").slice(0, 25) || "***");
  let payload =
    campo("00", "01") +
    campo("26", conta) +
    campo("52", "0000") +
    campo("53", "986") +
    (valor > 0 ? campo("54", valor.toFixed(2)) : "") +
    campo("58", "BR") +
    campo("59", limparTexto(nome, 25) || "LOJA") +
    campo("60", limparTexto(cidade, 15) || "BRASIL") +
    campo("62", campo("05", id)) +
    "6304";
  return payload + crc16(payload);
}
