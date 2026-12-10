#!/usr/bin/env bash
# Execute apenas em uma máquina de sua confiança. Nunca compartilhe os arquivos de assinatura.
set -Eeuo pipefail
umask 077
REPO=rykellmy31-star/CR_Jornada_Entregas
DIR="$HOME/.crj-android-signing"
for c in gh keytool openssl base64; do
  command -v "$c" >/dev/null || { echo "Dependência ausente: $c. Em Ubuntu: sudo apt-get install gh default-jre-headless openssl"; exit 1; }
done
gh auth status --hostname github.com >/dev/null 2>&1 || gh auth login --hostname github.com --web --scopes repo
SECRETS=$(gh secret list --repo "$REPO")
if printf '%s\n' "$SECRETS" | grep -Eq '^CRJ_KEYSTORE_(B64|PASSWORD)[[:space:]]'; then
  if [[ ! -s "$DIR/release.p12" || ! -s "$DIR/password" ]]; then
    echo "Já há segredo de assinatura no GitHub. Não será criado nem substituído. Recupere a chave original."
    exit 1
  fi
  if printf '%s\n' "$SECRETS" | grep -q '^CRJ_KEYSTORE_B64[[:space:]]' && printf '%s\n' "$SECRETS" | grep -q '^CRJ_KEYSTORE_PASSWORD[[:space:]]'; then
    echo "Segredos existentes preservados. Para publicar, execute o workflow Android."
    exit 0
  fi
fi
mkdir -p "$DIR"
chmod 700 "$DIR"
if [[ ! -e "$DIR/release.p12" && ! -e "$DIR/password" ]]; then
  openssl rand -hex 32 > "$DIR/password"
  export CRJ_KEYSTORE_PASSWORD="$(cat "$DIR/password")"
  keytool -genkeypair -storetype PKCS12 -keystore "$DIR/release.p12" -alias crjornada -keyalg RSA -keysize 3072 -validity 10000 -dname "CN=CR Jornada Entregas" -storepass:env CRJ_KEYSTORE_PASSWORD -keypass:env CRJ_KEYSTORE_PASSWORD
elif [[ ! -s "$DIR/release.p12" || ! -s "$DIR/password" ]]; then
  echo "Backup incompleto; não será sobrescrito."
  exit 1
fi
export CRJ_KEYSTORE_PASSWORD="$(cat "$DIR/password")"
keytool -list -keystore "$DIR/release.p12" -storepass:env CRJ_KEYSTORE_PASSWORD -alias crjornada >/dev/null
unset CRJ_KEYSTORE_PASSWORD
if ! printf '%s\n' "$SECRETS" | grep -q '^CRJ_KEYSTORE_B64[[:space:]]'; then base64 -w0 "$DIR/release.p12" | gh secret set CRJ_KEYSTORE_B64 --repo "$REPO"; fi
if ! printf '%s\n' "$SECRETS" | grep -q '^CRJ_KEYSTORE_PASSWORD[[:space:]]'; then printf '%s' "$(cat "$DIR/password")" | gh secret set CRJ_KEYSTORE_PASSWORD --repo "$REPO"; fi
echo "Assinatura permanente configurada. Faça backup seguro de $DIR e nunca envie os arquivos ao chat."
echo "A versão definitiva precisa ser compilada pelo workflow Android na branch android-piloto."
