export function openFromBusiness(input: {
  database(binding: string): Promise<unknown>; origin: string
  fetch(url: string, init: RequestInit): Promise<unknown>
  signer: { privateKey: CryptoKey; issuer: string; installationId: string; kid: string }; ownerId: string
}): Promise<string>
export const navigated: string
