// firebase-config.js — configuração pública do Firebase (não é segredo: quem protege os
// dados são as regras em firestore.rules) e o e-mail Google da conta da loja.
export const FIREBASE_CONFIG = {
  apiKey: "AIzaSyA7c-MtadovyE63ztm_HBbaAFZihq5LwO0",
  authDomain: "sonhogelado.firebaseapp.com",
  projectId: "sonhogelado",
  storageBucket: "sonhogelado.firebasestorage.app",
  messagingSenderId: "340417811837",
  appId: "1:340417811837:web:d823019e36ab49ec1ca814",
};

// Conta Google que pode ler os pedidos (precisa ser igual à das regras do Firestore).
export const EMAIL_LOJA = "acaimareques@gmail.com";

// SDK do Firebase carregado sob demanda (ES modules do CDN oficial).
export const SDK = "https://www.gstatic.com/firebasejs/10.12.2";
