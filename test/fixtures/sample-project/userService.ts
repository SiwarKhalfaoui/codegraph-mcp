export interface User {
  id: string;
  email: string;
}

function hashPassword(password: string): string {
  return `hashed:${password}`;
}

export function createUser(email: string, password: string): User {
  const hashed = hashPassword(password);
  return { id: "u_1", email };
}

export class UserRepository {
  findById(id: string): User | null {
    return null;
  }

  save(user: User): void {
    console.log(user);
  }
}
