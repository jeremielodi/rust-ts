// Run with JWT_SECRET set to a test secret. All credentials are synthetic.
import crypto from "node:crypto";
import { v4 as uuid } from "uuid";
import jwt from "jsonwebtoken";
import bcrypt from "bcrypt";

interface Claims {
  sub: string;
  exp: long;
  iat: long;
}

export async function main(): Promise<void> {
  const secret = process.env.JWT_SECRET || "";
  const id = crypto.randomUUID();
  const token = jwt.sign({ sub: id }, secret, { algorithm: "HS256", expiresIn: "15m" });
  const claims = jwt.verify(token, secret, { algorithms: ["HS256"] }) as Claims;
  console.log(claims.sub === id, claims.exp - claims.iat);
  const hash = await bcrypt.hash("example only", 10);
  const matches = await bcrypt.compare("example only", hash);
  console.log(matches, uuid());
  try {
    const expired = jwt.sign({ sub: id }, secret, { expiresIn: 0 });
    const rejected = jwt.verify(expired, secret) as Claims;
    console.log(rejected.sub);
  } catch (err) {
    console.log((err as Error).message);
  }
}
