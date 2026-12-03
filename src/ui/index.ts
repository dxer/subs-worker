export { UI_HTML } from "./html";
export { UI_CSS } from "./styles";
import { QR_JS } from "./qr";
import { UI_CLIENT_JS } from "./client";

export const UI_JS = `${QR_JS}\n${UI_CLIENT_JS}`;
