import { handleSignup } from "./authController";

export function main() {
  return handleSignup("a@example.com", "secret123");
}
