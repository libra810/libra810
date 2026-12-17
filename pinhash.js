// Bam PIN bang PBKDF2-HMAC-SHA256 (chay trong trinh duyet; ESP32 dung cung thuat toan)
export const PIN_ITERATIONS = 10000;

function hexToBytes(hex) {
    return Uint8Array.from(hex.match(/../g).map((h) => parseInt(h, 16)));
}

function bytesToHex(bytes) {
    return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Salt ngau nhien 16 byte (32 ky tu hex), moi nguoi dung mot salt rieng
export function newSaltHex() {
    return bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
}

// Tra ve hash 32 byte dang hex chu thuong
export async function hashPin(pin, saltHex, iterations = PIN_ITERATIONS) {
    const key = await crypto.subtle.importKey(
        "raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]
    );
    const bits = await crypto.subtle.deriveBits(
        { name: "PBKDF2", hash: "SHA-256", salt: hexToBytes(saltHex), iterations },
        key, 256
    );
    return bytesToHex(new Uint8Array(bits));
}
