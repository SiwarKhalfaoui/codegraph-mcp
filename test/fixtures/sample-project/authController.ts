import { createUser } from "./userService";

export function handleSignup(email: string, password: string) {
  const user = createUser(email, password);
  return user;
}
