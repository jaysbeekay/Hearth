// #944 — the passwords people reach for first. Only those of eight characters
// or more are listed: anything shorter is already refused for its length.
// Kept lower-case; a password is compared with its capitals ignored.
export const COMMON_PASSWORDS: ReadonlySet<string> = new Set([
  "password", "password1", "password12", "password123", "password1234", "password!", "password1!",
  "passw0rd", "p@ssword", "p@ssw0rd", "pa$$word", "passwort", "mypassword", "newpassword",
  "12345678", "123456789", "1234567890", "12345678910", "0123456789", "0987654321", "987654321",
  "87654321", "11111111", "00000000", "88888888", "99999999", "12341234", "11223344", "12121212",
  "123123123", "1234abcd", "abcd1234", "abc12345", "abc123456", "a1b2c3d4", "a1234567", "a12345678",
  "qwertyui", "qwertyuiop", "qwerty123", "qwerty1234", "qwerty12345", "1qaz2wsx", "1q2w3e4r",
  "1q2w3e4r5t", "q1w2e3r4", "q1w2e3r4t5", "qazwsxedc", "zaq12wsx", "asdfghjk", "asdfghjkl",
  "asdf1234", "zxcvbnm1", "1qazxsw2", "qweasdzxc", "iloveyou", "iloveyou1", "iloveyou2",
  "iloveyou12", "iloveyou123", "sunshine", "sunshine1", "princess", "princess1", "football",
  "football1", "baseball", "baseball1", "superman", "superman1", "starwars", "trustno1", "letmein1",
  "letmein123", "welcome1", "welcome123", "welcome1!", "admin123", "admin1234", "administrator",
  "changeme", "changeme1", "changeme123", "computer", "internet", "whatever", "michelle", "jennifer",
  "samantha", "victoria", "elizabeth", "jessica1", "michael1", "liverpool", "arsenal1", "chelsea1",
  "pokemon1", "spiderman", "blink182", "monkey123", "dragon123", "master123", "hello123",
  "hello1234", "test1234", "testtest", "secret123", "hearth123",
]);

export const COMMON_PASSWORD_MESSAGE = "That password is too common. Choose one that's harder to guess.";
export const OWN_EMAIL_PASSWORD_MESSAGE = "Your password can't be your email address.";

export function isCommonPassword(password: string): boolean {
  return COMMON_PASSWORDS.has(password.trim().toLowerCase());
}

export function isOwnEmail(password: string, email: string): boolean {
  return password.trim().toLowerCase() === email.trim().toLowerCase();
}
