import { db } from "./firebase-config.js";
import {
    collection,
    getDocs,
    limit,
    query,
    updateDoc,
    where
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";

const ADMIN_PASSWORD_ITERATIONS = 150000;

function bytesToHex(bytes) {
    return Array.from(new Uint8Array(bytes))
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join("");
}

function hexToBytes(hex) {
    const bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < bytes.length; i++) {
        bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    }
    return bytes;
}

async function hashAdminPassword(password) {
    if (!window.crypto?.subtle) {
        throw new Error("Web Crypto API không khả dụng");
    }

    const salt = crypto.getRandomValues(new Uint8Array(16));
    const passwordKey = await crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(password),
        "PBKDF2",
        false,
        ["deriveBits"]
    );
    const derivedBits = await crypto.subtle.deriveBits(
        {
            name: "PBKDF2",
            salt,
            iterations: ADMIN_PASSWORD_ITERATIONS,
            hash: "SHA-256"
        },
        passwordKey,
        256
    );

    return {
        algorithm: "PBKDF2-SHA-256",
        iterations: ADMIN_PASSWORD_ITERATIONS,
        salt: bytesToHex(salt),
        hash: bytesToHex(derivedBits)
    };
}

async function verifyAdminPassword(password, storedPassword) {
    if (typeof storedPassword === "string") {
        return password === storedPassword;
    }

    if (
        !storedPassword ||
        storedPassword.algorithm !== "PBKDF2-SHA-256"
    ) {
        return false;
    }

    const passwordKey = await crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(password),
        "PBKDF2",
        false,
        ["deriveBits"]
    );
    const derivedBits = await crypto.subtle.deriveBits(
        {
            name: "PBKDF2",
            salt: hexToBytes(storedPassword.salt),
            iterations: storedPassword.iterations,
            hash: "SHA-256"
        },
        passwordKey,
        256
    );

    return bytesToHex(derivedBits) === storedPassword.hash;
}

const cccdInput = document.getElementById("cccd");
const pinInput = document.getElementById("pin");
const loginButton = document.getElementById("loginBtn");
const loginError = document.getElementById("loginError");
const togglePassword = document.getElementById("togglePassword");
const rememberCheckbox = document.getElementById("remember");
const adminModeButton = document.getElementById("adminModeBtn");
const loginTitle = document.querySelector(".login-card h2");
const loginDescription = document.querySelector(".login-description");
const cccdLabel = document.querySelector('label[for="cccd"]');
const pinLabel = document.querySelector('label[for="pin"]');

let isAdminMode = false;

function showError(message) {
    loginError.textContent = message;
}

function clearError() {
    loginError.textContent = "";
}

togglePassword.addEventListener("click", () => {
    const isHidden = pinInput.type === "password";
    pinInput.type = isHidden ? "text" : "password";
    togglePassword.textContent = isHidden ? "🙈" : "👁";
});

async function loginUser() {
    clearError();

    const cccd = cccdInput.value.trim();
    const pin = pinInput.value.trim();

    if (!cccd || !pin) {
        showError("Vui lòng nhập đầy đủ CCCD và PIN.");
        return;
    }

    if (isAdminMode) {
        loginButton.disabled = true;
        loginButton.textContent = "Đang đăng nhập...";

        try {
            const adminQuery = query(
                collection(db, "admin"),
                where("email", "==", cccd),
                limit(1)
            );
            const snapshot = await getDocs(adminQuery);
            let admin = null;
            for (const candidate of snapshot.docs) {
                if (candidate.data().password === pin) {
                    admin = candidate;
                    break;
                }
            }

            if (!admin) {
                showError("Email hoặc mật khẩu Admin không đúng.");
                return;
            }

            localStorage.setItem("adminLoggedIn", "true");
            localStorage.setItem("adminEmail", cccd);
            localStorage.setItem("adminDocumentId", admin.id);
            window.location.href = "index.html";
        } catch (error) {
            console.error("Admin login failed:", error);
            showError("Không thể đăng nhập Admin lúc này.");
        } finally {
            loginButton.disabled = false;
            loginButton.textContent = "Đăng nhập";
        }

        return;
    }

    loginButton.disabled = true;
    loginButton.textContent = "Đang đăng nhập...";

    try {
        const usersQuery = query(
            collection(db, "registeredCabinets"),
            where("cancuoccongdan", "==", cccd),
            limit(10)
        );
        let snapshot = await getDocs(usersQuery);

        if (snapshot.empty) {
            const legacyUsersQuery = query(
                collection(db, "registeredCabinets"),
                where("cccd", "==", cccd),
                limit(10)
            );
            snapshot = await getDocs(legacyUsersQuery);
        }

        let user = null;
        for (const candidate of snapshot.docs) {
            if (
                await verifyAdminPassword(
                    pin,
                    candidate.data().pin
                )
            ) {
                user = candidate;
                break;
            }
        }

        if (!user) {
            showError("CCCD  hoặc PIN không đúng.");
            return;
        }

        if (typeof user.data().pin === "string") {
            await updateDoc(
                user.ref,
                { pin: await hashAdminPassword(pin) }
            );
        }

        const userData = user.data();
        const storage = rememberCheckbox.checked
            ? localStorage
            : sessionStorage;

        storage.setItem("userLoggedIn", "true");
        storage.setItem("userDocumentId", user.id);
        storage.setItem("userCccd", userData.cancuoccongdan || userData.cccd || cccd);
        window.location.href = "qruser.html";
    } catch (error) {
        console.error("User login failed:", error);
        showError("Không thể đăng nhập lúc này. Vui lòng thử lại.");
    } finally {
        loginButton.disabled = false;
        loginButton.textContent = "Đăng nhập";
    }
}

loginButton.addEventListener("click", loginUser);

adminModeButton.addEventListener("click", () => {
    isAdminMode = !isAdminMode;
    loginTitle.textContent = isAdminMode
        ? "Đăng nhập Admin"
        : "Đăng nhập người dùng";
    loginDescription.textContent = isAdminMode
        ? "Đăng nhập để quản lý hệ thống"
        : "Nhập thông tin do quản trị viên cung cấp";
    cccdLabel.textContent = isAdminMode ? "Email" : "CCCD";
    pinLabel.textContent = isAdminMode ? "Mật khẩu" : "PIN";
    cccdInput.placeholder = isAdminMode ? "Nhập email Admin" : "Nhập CCCD";
    pinInput.placeholder = isAdminMode ? "Nhập mật khẩu" : "Nhập PIN";
    cccdInput.inputMode = isAdminMode ? "email" : "numeric";
    pinInput.inputMode = isAdminMode ? "text" : "numeric";

    if (isAdminMode) {
        pinInput.removeAttribute("maxlength");
    } else {
        pinInput.maxLength = 10;
    }

    adminModeButton.textContent = isAdminMode
        ? "Đăng nhập người dùng"
        : "Đăng nhập quản trị viên";
    clearError();
});

[cccdInput, pinInput].forEach((input) => {
    input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
            loginUser();
        }
    });
});

const savedCccd = localStorage.getItem("userCccd");
if (savedCccd) {
    cccdInput.value = savedCccd;
    rememberCheckbox.checked = true;
}