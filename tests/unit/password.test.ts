import { describe, expect, it } from "vitest";
import { hashPassword, passwordProblem, verifyPassword } from "@/lib/auth/password";

describe("staff password hashing", () => {
  it("verifies the right password and rejects a wrong one", async () => {
    const h = await hashPassword("una frase bastante larga");
    expect(h).toMatch(/^scrypt\$15\$8\$1\$[\w-]+\$[\w-]+$/);
    expect(await verifyPassword("una frase bastante larga", h)).toBe(true);
    expect(await verifyPassword("una frase bastante larga ", h)).toBe(false);
  });

  it("salts every hash", async () => {
    expect(await hashPassword("misma-contraseña-1")).not.toBe(await hashPassword("misma-contraseña-1"));
  });

  it("rejects malformed or tampered hashes", async () => {
    const h = await hashPassword("otra frase larga 123");
    expect(await verifyPassword("otra frase larga 123", "bcrypt$xx")).toBe(false);
    expect(await verifyPassword("otra frase larga 123", h.replace("scrypt$15", "scrypt$40"))).toBe(false);
    expect(await verifyPassword("otra frase larga 123", h.slice(0, -4) + "AAAA")).toBe(false);
  });

  it("treats composed and decomposed accents as the same password", async () => {
    const h = await hashPassword("contraseña de la dueña");
    expect(await verifyPassword("contraseña de la dueña", h)).toBe(true);
  });
});

describe("password rules", () => {
  it("asks for at least 10 characters and not trivially guessable", () => {
    expect(passwordProblem("corta")).toMatch(/al menos 10/);
    expect(passwordProblem("aaaaaaaaaaaa")).toMatch(/sencilla/);
    expect(passwordProblem("1234567890")).toMatch(/adivinar/);
    expect(passwordProblem("ines.garcia-2026", { email: "ines.garcia@example.com" })).toMatch(/adivinar/);
    expect(passwordProblem("x".repeat(201))).toMatch(/máximo/);
    expect(passwordProblem("cafe con canela 42")).toBeNull();
  });
});
