import { db } from "./firebase-config.js";
import {
    collection,
    deleteField,
    deleteDoc,
    doc,
    getDoc,
    getDocs,
    setDoc,
    updateDoc
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";

/*
    KHOA GIFT-128 DUNG DE MA HOA NOI DUNG QR (32 ky tu hex).
    PHAI TRUNG VOI KHOA ma ESP32 gui cho FPGA khi giai ma.
    Luu y: bien nay nam trong file chay tren trinh duyet nen se bi lo
    cho ai tai duoc script.js. Chi dung cho demo.
*/
// Web KHÔNG còn giữ khóa GIFT-128: việc mã hóa/giải mã do FPGA (qua ESP32) đảm nhiệm.

const MQTT_CONFIG = {
    //host: "1a85a5ce64c04c998b01fe92b1f946f6.s1.eu.hivemq.cloud",
    host: "e612039b.ala.asia-southeast1.emqxsl.com",
    port: 8084,
    path: "/mqtt",
    topic: "esp32/lock",
    statusTopic: "esp32/status",
    doorTopic: "esp32/door",
    relayStatusTopic: "esp32/relay/status",
    encRequestTopic: "esp32/enc",
    encResultTopic: "esp32/enc/result",
    username: "xuanphuc",
    password: "tnxp2004108"
};

let mqttClient = null;
const pendingEncryptionRequests = new Map();

/* =====================================================
   SMART CABINET
   SCRIPT.JS
===================================================== */


/* =====================================================
   DATA
===================================================== */

let registeredCards = [];
const revealedCabinetIds = new Set();

let historyData = [];

const pendingHistoryWrites = new Map();

let pendingAction = null;

let selectedCardIndex = null;

let selectedCabinet = null;

let selectedHistoryId = null;

const TOTAL_CABINETS = 10;
const DEMO_CABINET_COUNT = 2;

const registeredCabinetsCollection =
    collection(db, "registeredCabinets");

const historyCollection =
    collection(db, "history");

const registrationHistoryCollection =
    collection(db, "registrationHistory");

function getLocalUserPinKey(cabinetId) {
    return `cabinetUserPin:${cabinetId}`;
}

function readLocalUserPin(cabinetId) {
    try {
        return localStorage.getItem(getLocalUserPinKey(cabinetId)) || "";
    } catch (error) {
        console.error("Không thể đọc PIN người dùng trên trình duyệt:", error);
        showToast("Không thể đọc PIN người dùng đã lưu trên trình duyệt.", "error");
        return "";
    }
}

function saveLocalUserPin(cabinetId, pin) {
    try {
        localStorage.setItem(getLocalUserPinKey(cabinetId), pin);
        return true;
    } catch (error) {
        console.error("Không thể lưu PIN người dùng trên trình duyệt:", error);
        showToast("Không thể lưu PIN người dùng trên trình duyệt này.", "error");
        return false;
    }
}

/* =====================================================
   ADMIN LOGIN CHECK
===================================================== */

const isLoggedIn =
    localStorage.getItem("adminLoggedIn") === "true"
    ||
    sessionStorage.getItem("adminLoggedIn") === "true";


if (!isLoggedIn) {

    window.location.replace(
        "login.html"
    );

}
/* =====================================================
   DOM
===================================================== */

const registerModal =
    document.getElementById("registerModal");

const adminPinModal =
    document.getElementById("adminPinModal");

const editModal =
    document.getElementById("editModal");

const renewModal =
    document.getElementById("renewModal");

const updatePinModal =
    document.getElementById("updatePinModal");

const deleteModal =
    document.getElementById("deleteModal");

const changeAdminPasswordModal =
    document.getElementById("changeAdminPasswordModal");

const changeAdminPinModal =
    document.getElementById("changeAdminPinModal");


/* =====================================================
   CLOCK
===================================================== */

function updateClock() {

    const clock =
        document.getElementById("clock");


    if (!clock) {
        return;
    }


    const now =
        new Date();


    const hours =
        String(now.getHours())
            .padStart(2, "0");


    const minutes =
        String(now.getMinutes())
            .padStart(2, "0");


    const seconds =
        String(now.getSeconds())
            .padStart(2, "0");


    clock.textContent =
        `${hours}:${minutes}:${seconds}`;
}


function renderCabinetControls() {

    const cabinetList =
        document.getElementById("cabinetList");

    if (cabinetList) {
        cabinetList.innerHTML = Array.from(
            { length: DEMO_CABINET_COUNT },
            (_, index) => {
                const cabinetNumber = index + 1;
                return `
                    <div class="cabinet-card">
                        <div class="cabinet-image" id="cabinetImage${cabinetNumber}">
                            <div class="cabinet-door">
                                <div class="handle"></div>
                            </div>
                        </div>
                        <div class="cabinet-info">
                            <h2>CABINET ${cabinetNumber}</h2>
                            <div class="status">
                                <span class="status-dot" id="statusDot${cabinetNumber}"></span>
                                <span id="statusText${cabinetNumber}">CLOSED</span>
                            </div>
                        </div>
                        <label class="switch">
                            <input type="checkbox" id="switch${cabinetNumber}">
                            <span class="slider"></span>
                        </label>
                    </div>
                `;
            }
        ).join("");
    }

    const cabinetSelect =
        document.getElementById("cabinetSelect");

    if (cabinetSelect) {
        cabinetSelect.innerHTML = Array.from(
            { length: TOTAL_CABINETS },
            (_, index) => {
                const cabinetNumber = index + 1;
                return `<option value="Cabinet ${cabinetNumber}">Cabinet ${cabinetNumber}</option>`;
            }
        ).join("");
    }

    const historyCabinet =
        document.getElementById("historyCabinet");

    if (historyCabinet) {
        historyCabinet.innerHTML = [
            '<option value="all">Tất cả tủ</option>',
            ...Array.from(
                { length: TOTAL_CABINETS },
                (_, index) => {
                    const cabinetNumber = index + 1;
                    return `<option value="Cabinet ${cabinetNumber}">Cabinet ${cabinetNumber}</option>`;
                }
            )
        ].join("");
    }

    Array.from(
        { length: DEMO_CABINET_COUNT },
        (_, index) => {
            const cabinetNumber = index + 1;
            const switchElement =
                document.getElementById(`switch${cabinetNumber}`);

            if (switchElement) {
                switchElement.onchange = function () {
                    selectedCabinet = cabinetNumber;
                    finishToggle();
                };
            }
        }
    );
}


updateClock();

renderCabinetControls();


setInterval(
    updateClock,
    1000
);


/* =====================================================
   DATE
===================================================== */

function getTodayInputDate() {

    const now =
        new Date();


    const year =
        now.getFullYear();


    const month =
        String(now.getMonth() + 1)
            .padStart(2, "0");


    const day =
        String(now.getDate())
            .padStart(2, "0");


    return `${year}-${month}-${day}`;
}


/* =====================================================
   FORMAT DATE
===================================================== */

function formatDate(date) {

    const d =
        new Date(date);


    const day =
        String(d.getDate())
            .padStart(2, "0");


    const month =
        String(d.getMonth() + 1)
            .padStart(2, "0");


    const year =
        d.getFullYear();


    return `${day}/${month}/${year}`;
}


/* =====================================================
   FORMAT DATE INPUT
===================================================== */

function formatDateFromInput(value) {

    if (!value) {
        return "";
    }


    const parts =
        value.split("-");


    if (parts.length !== 3) {
        return value;
    }


    return `${parts[2]}/${parts[1]}/${parts[0]}`;
}


/* =====================================================
   FORMAT TIME
===================================================== */

function formatTime(date) {

    return new Date(date)
        .toLocaleTimeString(
            "vi-VN",
            {
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit"
            }
        );
}


/* =====================================================
   INITIAL DATE
===================================================== */

const historyDate =
    document.getElementById(
        "historyDate"
    );


if (historyDate) {

    historyDate.value =
        getTodayInputDate();

}

const nowForExport = new Date();
const exportDateInput = document.getElementById("exportHistoryDate");
const exportMonthInput = document.getElementById("exportHistoryMonth");
const exportYearInput = document.getElementById("exportHistoryYear");

if (exportDateInput) {
    exportDateInput.value = getTodayInputDate();
}

if (exportMonthInput) {
    exportMonthInput.value = getTodayInputDate().slice(0, 7);
}

if (exportYearInput) {
    exportYearInput.value = String(nowForExport.getFullYear());
}


/* =====================================================
   UID / PERSONAL DATA
   DỰA TRÊN TÊN + CCCD ĐỂ GIẢM TRÙNG LẶP KHI DỮ LIỆU LỚN
===================================================== */

function normalizeSeed(value) {

    return String(value || "")
        .trim()
        .toUpperCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/\s+/g, "");

}

function buildUserSeed(owner, cccd) {

    const normalOwner = normalizeSeed(owner);
    const normalCccd = normalizeSeed(cccd);

    return `${normalOwner}|${normalCccd}` || "SMARTCABINET";

}

function generateDeterministicValue(seed, length, chars) {

    let hash = 2166136261;

    for (let i = 0; i < seed.length; i++) {

        hash ^= seed.charCodeAt(i);
        hash = Math.imul(hash, 16777619);

    }

    let result = "";

    for (let i = 0; i < length; i++) {

        hash = (hash + 0x9e3779b9) >>> 0;
        result += chars[hash % chars.length];

    }

    return result;

}

function generateUID(owner, cccd) {

    const seed = buildUserSeed(owner, cccd);
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ123456789";

    return generateDeterministicValue(
        `${seed}:UID`,
        32,
        chars
    );

}

function generatePersonalData(owner, cccd) {

    const seed = buildUserSeed(owner, cccd);
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";

    return generateDeterministicValue(
        `${seed}:PERSONAL`,
        32,
        chars
    );

}


/* =====================================================
   CABINET AVAILABILITY
===================================================== */

function isCabinetRegistered(cabinetName) {

    return registeredCards.some(
        card => card.cabinet === cabinetName
    );

}

function iscancuoccongdanRegistered(cancuoccongdan) {

    const normalizedCancuoccongdan =
        cancuoccongdan.trim().toLowerCase();

    return registeredCards.some(
        card =>
            String(card.cancuoccongdan || "")
                .trim()
                .toLowerCase() === normalizedCancuoccongdan
    );

}

function isValidCccd(cccd) {

    return /^\d{12}$/.test(String(cccd || "").trim());

}

["cancuoccongdanInput", "editcancuoccongdan"].forEach(
    id => {
        const input = document.getElementById(id);

        input?.addEventListener(
            "input",
            function () {
                input.value =
                    input.value
                        .replace(/\D/g, "")
                        .slice(0, 12);
            }
        );
    }
);

function syncCabinetAvailability() {

    const cabinetSelect =
        document.getElementById("cabinetSelect");

    const registerBtn =
        document.getElementById("openRegisterBtn");

    if (!cabinetSelect) {
        return;
    }

    const options =
        [...cabinetSelect.options];

    let hasAvailableCabinet = false;

    options.forEach(option => {

        const occupied =
            isCabinetRegistered(option.value);

        option.disabled = occupied;

        if (!occupied) {
            hasAvailableCabinet = true;
        }

    });

    const selectedValue =
        cabinetSelect.value;

    if (
        selectedValue &&
        !options.some(
            option =>
                option.value === selectedValue &&
                !option.disabled
        )
    ) {

        const firstAvailable =
            options.find(
                option => !option.disabled
            );

        if (firstAvailable) {
            cabinetSelect.value =
                firstAvailable.value;
        }

    }

    if (registerBtn) {
        registerBtn.disabled = !hasAvailableCabinet;
    }

}

/* =====================================================
   MODAL OPEN
===================================================== */

function openModal(modal) {

    if (!modal) {
        return;
    }


    modal.classList.add(
        "show"
    );

}


/* =====================================================
   MODAL CLOSE
===================================================== */

function closeModal(modal) {

    if (!modal) {
        return;
    }


    modal.classList.remove(
        "show"
    );

}


/* =====================================================
   CLOSE ALL MODALS
===================================================== */

function closeAllModals() {

    document.querySelectorAll(
        ".modal-overlay"
    ).forEach(
        modal => {

            modal.classList.remove(
                "show"
            );

        }
    );

}


/* =====================================================
   TOAST
===================================================== */

function showToast(
    message,
    type = "success"
) {

    const toast =
        document.getElementById(
            "toast"
        );


    if (!toast) {
        return;
    }


    toast.textContent =
        message;


    toast.classList.remove(
        "error"
    );


    if (type === "error") {

        toast.classList.add(
            "error"
        );

    }


    toast.classList.add(
        "show"
    );


    setTimeout(
        () => {

            toast.classList.remove(
                "show"
            );

        },
        2500
    );

}

function showFirestoreError(action, error) {

    console.error(`Firestore ${action} error:`, error);

    showToast(
        `${action} thất bại. Vui lòng thử lại.`,
        "error"
    );

}


/* =====================================================
   CLOSE BUTTONS
===================================================== */

document.querySelectorAll(
    "[data-close]"
).forEach(
    button => {

        button.addEventListener(
            "click",
            () => {

                const modalId =
                    button.dataset.close;


                const modal =
                    document.getElementById(
                        modalId
                    );


                closeModal(
                    modal
                );

            }
        );

    }
);


/* =====================================================
   CLICK OUTSIDE MODAL
===================================================== */

document.querySelectorAll(
    ".modal-overlay"
).forEach(
    modal => {

        modal.addEventListener(
            "click",
            event => {

                if (
                    event.target === modal
                ) {

                    closeModal(
                        modal
                    );

                }

            }
        );

    }
);


/* =====================================================
   ADMIN AUTHENTICATION
===================================================== */

function requireAdmin(
    action,
    index = null
) {

    pendingAction =
        action;


    selectedCardIndex =
        index;

    const sharedPinActions = [
        "edit",
        "renew",
        "pin"
    ];

    if (
        sharedPinActions.includes(action) &&
        sessionStorage.getItem("cabinetActionsAdminPinVerified") === "true"
    ) {
        if (action === "edit") {
            openEditModalForSelectedCard();
        } else {
            executeAdminAction();
        }

        return;
    }


    const pinInput =
        document.getElementById(
            "adminPinInput"
        );


    const error =
        document.getElementById(
            "adminPinError"
        );


    if (pinInput) {

        pinInput.value = "";

    }


    if (error) {

        error.classList.remove(
            "show"
        );

    }


    openModal(
        adminPinModal
    );


    setTimeout(
        () => {

            pinInput?.focus();

        },
        100
    );

}

function openEditModalForSelectedCard() {
    const card = registeredCards[selectedCardIndex];

    if (!card) {
        pendingAction = null;
        return;
    }

    document.getElementById("editOwner").value =
        card.owner || "";
    document.getElementById("editcancuoccongdan").value =
        card.cancuoccongdan || "";
    document.getElementById("editPhone").value =
        card.phone || "";
    document.getElementById("editUserPin").value =
        card.userPin || "";
    document.getElementById("editPersonalData").value =
        card.personalData || "";

    openModal(editModal);
    pendingAction = null;
}


/* =====================================================
   ADMIN PIN CONFIRM
===================================================== */

async function confirmAdminPin() {

    const pinInput =
        document.getElementById(
            "adminPinInput"
        );


    const error =
        document.getElementById(
            "adminPinError"
        );


    const pin =
        pinInput?.value.trim();


    const adminDocumentId =
        localStorage.getItem("adminDocumentId");


    let isValidAdminPassword = false;


    if (adminDocumentId && pin) {

        try {

            const adminSnapshot = await getDoc(
                doc(db, "admin", adminDocumentId)
            );

            isValidAdminPassword =
                adminSnapshot.exists() &&
                adminSnapshot.data().pin === pin;

        } catch (error) {

            console.error("Không thể xác thực Admin:", error);

        }

    }


    if (!isValidAdminPassword) {

        error.textContent =
            "PIN ADMIN không chính xác.";


        error.classList.add(
            "show"
        );


        return;

    }


    error.classList.remove(
        "show"
    );


    closeModal(
        adminPinModal
    );

    if (["edit", "renew", "pin"].includes(pendingAction)) {
        sessionStorage.setItem("cabinetActionsAdminPinVerified", "true");
    }

    if (pendingAction === "edit") {
        openEditModalForSelectedCard();
        return;

    }

    await executeAdminAction();

}


document.getElementById(
    "confirmAdminPin"
)?.addEventListener(
    "click",
    confirmAdminPin
);


/* =====================================================
   ENTER ADMIN PIN
===================================================== */

document.getElementById(
    "adminPinInput"
)?.addEventListener(
    "keydown",
    event => {

        if (
            event.key === "Enter"
        ) {

            confirmAdminPin();

        }

    }
);


/* =====================================================
   CHANGE ADMIN PASSWORD
===================================================== */

document.getElementById(
    "changeAdminPasswordBtn"
)?.addEventListener(
    "click",
    () => {

        document.getElementById(
            "currentAdminPassword"
        ).value = "";

        document.getElementById(
            "newAdminPassword"
        ).value = "";

        document.getElementById(
            "confirmAdminPassword"
        ).value = "";

        document.getElementById(
            "adminPasswordError"
        ).textContent = "";

        openModal(changeAdminPasswordModal);

    }
);


document.getElementById(
    "saveAdminPasswordBtn"
)?.addEventListener(
    "click",
    async () => {

        const currentPassword = document.getElementById(
            "currentAdminPassword"
        ).value.trim();

        const newPassword = document.getElementById(
            "newAdminPassword"
        ).value.trim();

        const confirmPassword = document.getElementById(
            "confirmAdminPassword"
        ).value.trim();

        const error = document.getElementById(
            "adminPasswordError"
        );

        const adminDocumentId =
            localStorage.getItem("adminDocumentId");


        if (!adminDocumentId) {
            error.textContent =
                "Phiên đăng nhập cũ. Vui lòng đăng xuất và đăng nhập lại.";
            return;
        }


        if (!currentPassword || !newPassword || !confirmPassword) {
            error.textContent = "Vui lòng nhập đầy đủ mật khẩu.";
            return;
        }


        if (newPassword.length < 4) {
            error.textContent = "Mật khẩu mới phải có ít nhất 4 ký tự.";
            return;
        }


        if (newPassword !== confirmPassword) {
            error.textContent = "Xác nhận mật khẩu mới không khớp.";
            return;
        }


        try {

            const adminReference = doc(
                db,
                "admin",
                adminDocumentId
            );
            const adminSnapshot =
                await getDoc(adminReference);


            if (
                !adminSnapshot.exists() ||
                adminSnapshot.data().password !== currentPassword
            ) {
                error.textContent = "Mật khẩu hiện tại không đúng.";
                return;
            }


            await updateDoc(
                adminReference,
                { password: newPassword }
            );

            closeModal(changeAdminPasswordModal);
            showToast("Đổi mật khẩu Admin thành công");

        } catch (changePasswordError) {

            console.error(
                "Không thể đổi mật khẩu Admin:",
                changePasswordError
            );
            error.textContent = "Không thể đổi mật khẩu lúc này.";

        }

    }
);


/* =====================================================
   CHANGE ADMIN PIN
===================================================== */

document.getElementById(
    "changeAdminPinBtn"
)?.addEventListener(
    "click",
    () => {

        document.getElementById(
            "currentAdminPin"
        ).value = "";

        document.getElementById(
            "newAdminPin"
        ).value = "";

        document.getElementById(
            "confirmNewAdminPin"
        ).value = "";

        document.getElementById(
            "adminPinChangeError"
        ).textContent = "";

        openModal(changeAdminPinModal);

    }
);


document.getElementById(
    "saveAdminPinBtn"
)?.addEventListener(
    "click",
    async () => {

        const currentPin = document.getElementById(
            "currentAdminPin"
        ).value.trim();

        const newPin = document.getElementById(
            "newAdminPin"
        ).value.trim();

        const confirmPin = document.getElementById(
            "confirmNewAdminPin"
        ).value.trim();

        const error = document.getElementById(
            "adminPinChangeError"
        );

        const adminDocumentId =
            localStorage.getItem("adminDocumentId");


        if (!adminDocumentId) {
            error.textContent =
                "Phiên đăng nhập cũ. Vui lòng đăng xuất và đăng nhập lại.";
            return;
        }


        if (!/^\d{4,10}$/.test(newPin)) {
            error.textContent = "PIN mới phải gồm 4-10 chữ số.";
            return;
        }


        if (newPin !== confirmPin) {
            error.textContent = "Xác nhận PIN mới không khớp.";
            return;
        }


        try {

            const adminReference = doc(
                db,
                "admin",
                adminDocumentId
            );
            const adminSnapshot =
                await getDoc(adminReference);


            if (
                !adminSnapshot.exists() ||
                adminSnapshot.data().pin !== currentPin
            ) {
                error.textContent = "PIN hiện tại không đúng.";
                return;
            }


            await updateDoc(
                adminReference,
                { pin: newPin }
            );

            closeModal(changeAdminPinModal);
            showToast("Đổi PIN Admin thành công");

        } catch (changePinError) {

            console.error(
                "Không thể đổi PIN Admin:",
                changePinError
            );
            error.textContent = "Không thể đổi PIN lúc này.";

        }

    }
);


/* =====================================================
   EXECUTE ADMIN ACTION
===================================================== */

async function executeAdminAction() {

    switch (pendingAction) {

        case "register":

            await finishRegister();

            break;


        case "edit":

            await finishEdit();

            break;

        case "viewCard":

            openCardDetails(selectedCardIndex);

            break;

        case "revealSensitive": {
            const card = registeredCards[selectedCardIndex];
            if (card) {
                revealedCabinetIds.add(getCabinetId(card));
                renderCards();
            }
            break;
        }

        case "renew":

            await finishRenew();

            break;


        case "pin":

            await finishUpdatePin();

            break;


        case "delete":

            await finishDelete();

            break;


        case "deleteHistory":

            await finishDeleteHistory();

            break;


        default:

            break;

    }


    pendingAction =
        null;

}


/* =====================================================
   REGISTER - OPEN
===================================================== */

document.getElementById(
    "openRegisterBtn"
)?.addEventListener(
    "click",
    openRegisterModal
);


function openRegisterModal() {

    const cabinetSelect =
        document.getElementById(
            "cabinetSelect"
        );

    if (!cabinetSelect) {
        return;
    }

    const cabinet =
        cabinetSelect.value;

    if (isCabinetRegistered(cabinet)) {

        showToast(
            `Cabinet ${cabinet} đã có người đăng ký`,
            "error"
        );

        syncCabinetAvailability();

        return;

    }

    document.getElementById(
        "modalCabinet"
    ).textContent =
        cabinet;


    const cccdInput =
        document.getElementById("cancuoccongdanInput");

    const cccdValue =
        cccdInput ? cccdInput.value.trim() : "";
    const ownerValue =
        document.getElementById("ownerInput")?.value.trim() || "";

    document.getElementById(
        "modalUID"
    ).textContent =
        generateUID(ownerValue, cccdValue);


    document.getElementById(
        "ownerInput"
    ).value = "";

document.getElementById(
        "cancuoccongdanInput"
    ).value = "";

    document.getElementById(
        "phoneInput"
    ).value = "";

    document.getElementById(
        "userPinInput"
    ).value = "";


    openModal(
        registerModal
    );

}


/* =====================================================
   REGISTER - SAVE
===================================================== */

document.getElementById(
    "registerSaveBtn"
)?.addEventListener(
    "click",
    function () {

        const owner =
            document.getElementById(
                "ownerInput"
            ).value.trim();
        const cancuoccongdan =
            document.getElementById(
                "cancuoccongdanInput"
            ).value.trim();

        const phone =
            document.getElementById(
                "phoneInput"
            ).value.trim();

        const userPin =
            document.getElementById(
                "userPinInput"
            ).value.trim();

        const cabinet =
            document.getElementById(
                "cabinetSelect"
            )?.value;


        if (cabinet && isCabinetRegistered(cabinet)) {

            showToast(
                `Cabinet ${cabinet} đã có người đăng ký`,
                "error"
            );

            syncCabinetAvailability();

            return;

        }


        if (!owner) {

            alert(
                "Vui lòng nhập Owner."
            );

            return;

        }
        if (!cancuoccongdan) {

            alert(
                "Vui lòng nhập Căn cước công dân."
            );

            return;

        }

        if (!isValidCccd(cancuoccongdan)) {

            alert(
                "CCCD phải gồm đúng 12 chữ số."
            );

            return;

        }

        if (iscancuoccongdanRegistered(cancuoccongdan)) {

            showToast(
                "Căn cước công dân này đã đăng ký tủ",
                "error"
            );

            return;

        }

        if (!phone) {

            alert(
                "Vui lòng nhập Phone."
            );

            return;

        }

        if (!/^\d{4,10}$/.test(userPin)) {

            alert(
                "PIN người dùng phải gồm 4-10 chữ số."
            );

            return;

        }


        closeModal(
            registerModal
        );


        /*
            Đăng ký cần xác nhận Admin.
        */

        requireAdmin(
            "register"
        );

    }
);


/* =====================================================
   REGISTER - FINISH
===================================================== */

async function finishRegister() {

    const cabinet =
        document.getElementById(
            "modalCabinet"
        ).textContent;


    const owner =
        document.getElementById(
            "ownerInput"
        ).value.trim();
    const cancuoccongdan =
        document.getElementById(
            "cancuoccongdanInput"
        ).value.trim();

    if (!isValidCccd(cancuoccongdan)) {
        showToast(
            "CCCD phải gồm đúng 12 chữ số.",
            "error"
        );
        return;
    }

    const phone =
        document.getElementById(
            "phoneInput"
        ).value.trim();

    const userPin =
        document.getElementById(
            "userPinInput"
        ).value.trim();


    const uid =
        generateUID(owner, cancuoccongdan);

    document.getElementById(
        "modalUID"
    ).textContent = uid;


    if (iscancuoccongdanRegistered(cancuoccongdan)) {

        showToast(
            "Căn cước công dân này đã đăng ký tủ",
            "error"
        );

        return;

    }


    const now =
        new Date();


    const expiration =
        new Date(now);


    expiration.setMonth(
        expiration.getMonth() + 1
    );


    // Sinh payload QR gốc 16 byte; ciphertext do FPGA tạo sau khi bấm nút mã hóa.
    const rnd = crypto.getRandomValues(new Uint8Array(8));
    const qrId = Array.from(rnd, x => x.toString(16).padStart(2, "0")).join("").toUpperCase();
    const issued = Math.floor(Date.now() / 1000);
    const qr = window.GIFT128.makeQrPlainPayload(qrId, issued);
    const card = {

        id:
            Date.now(),

        cabinet,

        owner,
        cancuoccongdan,
        phone,

        uid,
        userPin,
        pin: userPin,

        signupDate:
            formatDate(now),

        expirationDate:
            formatDate(expiration),

        personalData:
            qr.plainHex,

        ciphertext:
            "",

        qrId:
            qr.qrId,

        qrIssued:
            qr.issued

    };

    let localPinSaved = false;

    try {

        const firestoreData = {
            cabinet,
            owner,
            expirationDate: card.expirationDate,
            cancuoccongdan,
            personalData: card.personalData,
            phone,
            pin: card.pin,
            qrId: card.qrId,
            qrIssued: card.qrIssued,
            signupDate: card.signupDate,
            ciphertext: ""
        };

        await setDoc(
            doc(registrationHistoryCollection, uid),
            {
                ...firestoreData,
                registrationDocumentId: uid,
                status: "active"
            }
        );

        await setDoc(
            doc(
                db,
                "registeredCabinets",
                uid
            ),
            firestoreData
        );

        card.firestoreId = uid;
        localPinSaved = saveLocalUserPin(uid, userPin);
        registeredCards.push(card);

    } catch (error) {

        showFirestoreError("Đăng ký", error);
        return;

    }


    addHistory(
        cabinet,
        "REGISTER",
        "SUCCESS",
        "ADMIN",
        ""
    );

    syncCabinetAvailability();

    renderCards();

    renderHistory();


    showToast(
        localPinSaved
            ? "Đăng ký Cabinet thành công"
            : "Đăng ký thành công, nhưng không thể lưu PIN trên trình duyệt này",
        localPinSaved ? "success" : "error"
    );

}


/* =====================================================
   RENDER CARDS
===================================================== */

function getCabinetSortNumber(cabinetName) {

    const match =
        String(cabinetName).match(/(\d+)/);

    return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;

}

function getCabinetId(card) {
    return String(card.firestoreId || card.uid || card.id);
}


function renderCards() {

    const tbody =
        document.getElementById(
            "registeredTableBody"
        );


    if (!tbody) {
        return;
    }


    tbody.innerHTML = "";


    if (
        registeredCards.length === 0
    ) {

        tbody.innerHTML = `

            <tr>

                <td
                    colspan="12"
                    class="empty"
                >
                    Không có thẻ nào trong hệ thống.
                </td>

            </tr>

        `;


        return;

    }


    const sortedCards = [...registeredCards].sort(
        (a, b) =>
            getCabinetSortNumber(a.cabinet) -
            getCabinetSortNumber(b.cabinet)
    );


    sortedCards.forEach(
        card => {
            const index = registeredCards.indexOf(card);
            const isSensitiveInfoRevealed =
                revealedCabinetIds.has(getCabinetId(card));

            const displayedCccd =
                isSensitiveInfoRevealed
                    ? card.cancuoccongdan || "---"
                    : "---";
            const displayedPhone =
                isSensitiveInfoRevealed
                    ? card.phone || "---"
                    : "---";
            const displayedUid =
                isSensitiveInfoRevealed
                    ? card.uid || card.firestoreId || "---"
                    : "---";
            const displayedPin =
                isSensitiveInfoRevealed
                    ? card.userPin || card.pin || "---"
                    : "---";
            const displayedPersonalData =
                isSensitiveInfoRevealed
                    ? card.personalData || "---"
                    : "---";

            const row =
                document.createElement(
                    "tr"
                );


            row.innerHTML = `

                <td>
                    ${escapeHTML(
                        card.cabinet
                    )}
                </td>

                <td>
                    ${escapeHTML(
                        displayedCccd
                    )}
                </td>

                <td>
                    ${escapeHTML(
                        card.owner
                    )}
                </td>

                <td>
                    ${escapeHTML(
                        displayedPhone
                    )}
                </td>

                <td>
                    ${escapeHTML(
                        displayedUid
                    )}
                </td>

                <td>
                    ${escapeHTML(
                        displayedPin
                    )}
                </td>

                <td>
                    ${card.signupDate}
                </td>

                <td>
                    ${card.expirationDate}
                </td>

                <td>
                    ${escapeHTML(
                        displayedPersonalData
                    )}
                </td>

                <td>

                    <button
                        class="table-btn edit-btn"
                        data-action="edit"
                        data-index="${index}"
                    >
                        Edit
                    </button>

                    <button
                        class="table-btn view-btn"
                        data-action="toggle-sensitive"
                        data-index="${index}"
                    >
                        ${isSensitiveInfoRevealed ? "Ẩn" : "Hiện"}
                    </button>


                    <button
                        class="table-btn renew-btn"
                        data-action="renew"
                        data-index="${index}"
                    >
                        Gia hạn
                    </button>


                    <button
                        class="table-btn pin-btn"
                        data-action="pin"
                        data-index="${index}"
                    >
                        PIN
                    </button>

                </td>

                <td class="ciphertext-cell">
                    <div class="ciphertext-actions">
                    <button
                        class="table-btn view-btn"
                        data-action="view"
                        data-index="${index}"
                    >
                        Xem
                    </button>

                    <button
                        class="table-btn send-btn"
                        data-action="send"
                        data-index="${index}"
                    >
                        encryption
                    </button>
                    </div>

                </td>


                <td>

                    <button
                        class="table-btn delete-table-btn"
                        data-action="delete"
                        data-index="${index}"
                    >
                        Delete
                    </button>

                </td>

            `;


            tbody.appendChild(
                row
            );

        }
    );

}


/* =====================================================
   ESCAPE HTML
===================================================== */

function escapeHTML(value) {

    return String(value)
        .replaceAll(
            "&",
            "&amp;"
        )
        .replaceAll(
            "<",
            "&lt;"
        )
        .replaceAll(
            ">",
            "&gt;"
        )
        .replaceAll(
            '"',
            "&quot;"
        )
        .replaceAll(
            "'",
            "&#039;"
        );

}


document.getElementById(
    "registeredTableBody"
)?.addEventListener(
    "click",
    event => {

        const button =
            event.target.closest("button[data-action]");

        if (!button) {
            return;
        }

        const index =
            Number(button.dataset.index);

        switch (button.dataset.action) {

            case "edit":
                editCard(index);
                break;

            case "renew":
                renewCard(index);
                break;

            case "pin":
                updatePin(index);
                break;

            case "view":
                requireAdmin("viewCard", index);
                break;

            case "toggle-sensitive": {
                const card = registeredCards[index];
                if (!card) {
                    return;
                }

                const cabinetId = getCabinetId(card);
                if (revealedCabinetIds.has(cabinetId)) {
                    revealedCabinetIds.delete(cabinetId);
                    renderCards();
                } else {
                    requireAdmin("revealSensitive", index);
                }
                break;
            }

            case "send":
                sendCardData(index, button);
                break;

            case "delete":
                deleteCard(index);
                break;

            default:
                break;

        }

    }
);

function openCardDetails(index) {
    const card = registeredCards[index];

    if (!card) {
        return;
    }

    document.getElementById("detailOwner").textContent =
        card.owner || "---";
    document.getElementById("detailCccd").textContent =
        card.cancuoccongdan || "---";
    document.getElementById("detailPhone").textContent =
        card.phone || "---";
    document.getElementById("detailPersonalData").textContent =
        card.personalData || "---";
    document.getElementById("detailCiphertext").textContent =
        card.ciphertext || "---";

    openModal(document.getElementById("cardDetailsModal"));
}

function requestEncryption(card, sendButton) {
    if (!card.qrId || !card.qrIssued) {
        showToast("Thiếu qrId/issued, hãy đăng ký lại.", "error");
        return false;
    }

    if (!/^[0-9a-fA-F]{32}$/.test(card.personalData || "")) {
        showToast("Mã QR gốc phải có đúng 32 ký tự hex.", "error");
        return false;
    }

    if (!mqttClient || !mqttClient.connected) {
        pendingEncryptionRequests.set(card.firestoreId, card);
        if (sendButton) {
            showToast("HiveMQ chưa kết nối. Yêu cầu mã hóa sẽ tự gửi khi kết nối.");
        }
        return true;
    }

    // Gửi cả payload QR gốc để ESP32 chuyển tiếp sang FPGA mã hóa.
    const message = JSON.stringify({
        id: card.firestoreId,
        qrId: card.qrId,
        issued: card.qrIssued,
        personalData: card.personalData
    });

    pendingEncryptionRequests.delete(card.firestoreId);
    if (sendButton) sendButton.disabled = true;

    mqttClient.publish(
        MQTT_CONFIG.encRequestTopic,
        message,
        { qos: 1 },
        publishError => {
            if (sendButton) sendButton.disabled = false;
            if (publishError) {
                pendingEncryptionRequests.set(card.firestoreId, card);
                console.error("Không thể gửi MQTT:", publishError);
                showToast("Gửi MQTT thất bại. Yêu cầu sẽ được gửi lại khi kết nối.");
                return;
            }
            showToast("Đã gửi yêu cầu mã hóa, đang chờ FPGA trả ciphertext...");
        }
    );
    return true;
}

function flushPendingEncryptionRequests() {
    for (const card of pendingEncryptionRequests.values()) {
        requestEncryption(card);
    }
}

function sendCardData(index, sendButton) {
    const card = registeredCards[index];
    if (!card) {
        showToast("Không tìm thấy đăng ký Cabinet", "error");
        return;
    }
    requestEncryption(card, sendButton);
}


/* =====================================================
   EDIT
===================================================== */

function editCard(index) {

    const card =
        registeredCards[index];


    if (!card) {
        return;
    }


    selectedCardIndex =
        index;


    requireAdmin(
        "edit",
        index
    );

}


/* =====================================================
   EDIT - SAVE
===================================================== */

document.getElementById(
    "saveEditBtn"
)?.addEventListener(
    "click",
    async function () {

        const owner =
            document.getElementById(
                "editOwner"
            ).value.trim();
        const cancuoccongdan =
            document.getElementById(
                "editcancuoccongdan"
            ).value.trim();

        const phone =
            document.getElementById(
                "editPhone"
            ).value.trim();


        if (!owner || !cancuoccongdan || !phone) {

            alert(
                "Owner, CCCD và Phone không được để trống."
            );

            return;

        }

        if (!isValidCccd(cancuoccongdan)) {

            alert(
                "CCCD phải gồm đúng 12 chữ số."
            );

            return;

        }


        closeModal(
            editModal
        );


        await finishEdit();

    }
);


/* =====================================================
   EDIT - FINISH
===================================================== */

async function finishEdit() {

    const card =
        registeredCards[
            selectedCardIndex
        ];


    if (!card) {
        return;
    }


    const owner =
        document.getElementById(
            "editOwner"
        ).value.trim();
    const cancuoccongdan =
        document.getElementById(
            "editcancuoccongdan"
        ).value.trim();

    if (!isValidCccd(cancuoccongdan)) {
        showToast(
            "CCCD phải gồm đúng 12 chữ số.",
            "error"
        );
        return;
    }

    const phone =
        document.getElementById(
            "editPhone"
        ).value.trim();

    const personalData =
        document.getElementById(
            "editPersonalData"
        ).value.trim();

    try {

        await updateDoc(
            doc(db, "registeredCabinets", card.firestoreId),
            {
                owner,
                cancuoccongdan,
                phone,
                personalData
            }
        );

    } catch (error) {

        showFirestoreError("Cập nhật thông tin", error);
        return;

    }

    card.owner = owner;
    card.cancuoccongdan = cancuoccongdan;
    card.phone = phone;
    card.personalData = personalData;


    addHistory(
        card.cabinet,
        "EDIT",
        "SUCCESS",
        "ADMIN",
        " "
    );


    renderCards();

    renderHistory();


    showToast(
        "Đã cập nhật thông tin"
    );

}


/* =====================================================
   RENEW
===================================================== */

function renewCard(index) {

    const card =
        registeredCards[index];


    if (!card) {
        return;
    }


    selectedCardIndex =
        index;


    document.getElementById(
        "renewMonth"
    ).value =
        "1";


    openModal(
        renewModal
    );

}


/* =====================================================
   RENEW - CONFIRM
===================================================== */

document.getElementById(
    "renewConfirmBtn"
)?.addEventListener(
    "click",
    function () {

        closeModal(
            renewModal
        );


        requireAdmin(
            "renew",
            selectedCardIndex
        );

    }
);


/* =====================================================
   RENEW - FINISH
===================================================== */

async function finishRenew() {

    const card =
        registeredCards[
            selectedCardIndex
        ];


    if (!card) {
        return;
    }


    const months =
        Number(
            document.getElementById(
                "renewMonth"
            ).value
        );


    const parts =
        card.expirationDate.split(
            "/"
        );


    const expiration =
        new Date(
            Number(parts[2]),
            Number(parts[1]) - 1,
            Number(parts[0])
        );


    expiration.setMonth(
        expiration.getMonth() + months
    );


    const expirationDate =
        formatDate(
            expiration
        );

    try {

        await updateDoc(
            doc(db, "registeredCabinets", card.firestoreId),
            { expirationDate }
        );

    } catch (error) {

        showFirestoreError("Gia hạn", error);
        return;

    }

    card.expirationDate = expirationDate;


    addHistory(
        card.cabinet,
        "RENEW",
        "SUCCESS",
        "ADMIN",
        `Gia hạn ${months} tháng`
    );


    renderCards();

    renderHistory();


    showToast(
        `Đã gia hạn ${months} tháng`
    );

}


/* =====================================================
   UPDATE PIN
===================================================== */

function updatePin(index) {

    const card =
        registeredCards[index];


    if (!card) {
        return;
    }


    selectedCardIndex =
        index;


    document.getElementById(
        "newPinInput"
    ).value = "";


    document.getElementById(
        "confirmNewPinInput"
    ).value = "";


    document.getElementById(
        "newPinError"
    ).classList.remove(
        "show"
    );


    openModal(
        updatePinModal
    );

}


/* =====================================================
   UPDATE PIN - CHECK
===================================================== */

document.getElementById(
    "updatePinBtn"
)?.addEventListener(
    "click",
    function () {

        const newPin =
            document.getElementById(
                "newPinInput"
            ).value.trim();


        const confirmPin =
            document.getElementById(
                "confirmNewPinInput"
            ).value.trim();


        const error =
            document.getElementById(
                "newPinError"
            );


        if (
            !/^\d{4,10}$/.test(
                newPin
            )
        ) {

            error.textContent =
                "PIN phải gồm 4-10 chữ số.";


            error.classList.add(
                "show"
            );


            return;

        }


        if (
            newPin !== confirmPin
        ) {

            error.textContent =
                "PIN xác nhận không giống nhau.";


            error.classList.add(
                "show"
            );


            return;

        }


        error.classList.remove(
            "show"
        );


        closeModal(
            updatePinModal
        );


        requireAdmin(
            "pin",
            selectedCardIndex
        );

    }
);


/* =====================================================
   UPDATE PIN - FINISH
===================================================== */

async function finishUpdatePin() {

    const card =
        registeredCards[
            selectedCardIndex
        ];


    if (!card) {
        return;
    }


    const pin =
        document.getElementById(
            "newPinInput"
        ).value.trim();

    try {

        await updateDoc(
            doc(db, "registeredCabinets", card.firestoreId),
            {
                pin,
                pinSalt: deleteField(),
                pinHash: deleteField(),
                pinIter: deleteField(),
                userPin: deleteField()
            }
        );

    } catch (error) {

        showFirestoreError("Đổi PIN", error);
        return;

    }

    card.pin = pin;
    card.userPin = pin;
    const localPinSaved = saveLocalUserPin(card.firestoreId, pin);

    const editUserPinInput =
        document.getElementById("editUserPin");
    if (editUserPinInput) {
        editUserPinInput.value = pin;
    }


    addHistory(
        card.cabinet,
        "UPDATE PIN",
        "SUCCESS",
        "ADMIN",
        " "
    );


    renderCards();

    renderHistory();


    showToast(
        localPinSaved
            ? "Cập nhật PIN thành công"
            : "Đã đổi PIN xác thực, nhưng không thể lưu PIN hiển thị trên trình duyệt",
        localPinSaved ? "success" : "error"
    );

}


/* =====================================================
   DELETE
===================================================== */

function deleteCard(index) {

    const card =
        registeredCards[index];


    if (!card) {
        return;
    }


    selectedCardIndex =
        index;


    document.getElementById(
        "deleteCabinetName"
    ).textContent =
        `${card.cabinet} - ${card.owner}`;


    openModal(
        deleteModal
    );

}


/* =====================================================
   DELETE - CONFIRM
===================================================== */

document.getElementById(
    "confirmDeleteBtn"
)?.addEventListener(
    "click",
    function () {

        closeModal(
            deleteModal
        );


        requireAdmin(
            "delete",
            selectedCardIndex
        );

    }
);


/* =====================================================
   DELETE - FINISH
===================================================== */

async function finishDelete() {

    const card =
        registeredCards[
            selectedCardIndex
        ];


    if (!card) {
        return;
    }


    try {
        const activeReference =
            doc(db, "registeredCabinets", card.firestoreId);
        const activeSnapshot =
            await getDoc(activeReference);
        const archivedData =
            activeSnapshot.exists()
                ? activeSnapshot.data()
                : card;
        const archivedReference =
            doc(registrationHistoryCollection, card.firestoreId);

        await setDoc(
            archivedReference,
            {
                ...archivedData,
                originalDocumentId: card.firestoreId,
                deletedAt: new Date().toISOString(),
                deletedBy: "ADMIN",
                status: "deleted"
            },
            { merge: true }
        );

        await deleteDoc(activeReference);

    } catch (error) {

        showFirestoreError("Xóa đăng ký", error);
        return;

    }

    registeredCards.splice(
        selectedCardIndex,
        1
    );

    syncCabinetAvailability();

    renderCards();

    renderHistory();


    showToast(
        "Đã xóa đăng ký Cabinet"
    );

}


/* =====================================================
   CABINET SWITCH 1
   KHÔNG CẦN ADMIN PIN
===================================================== */

function publishCabinetCommand(command) {

    if (!mqttClient || !mqttClient.connected) {
        console.warn("HiveMQ chưa kết nối, không gửi được", command);
        return;
    }


    mqttClient.publish(
        MQTT_CONFIG.topic,
        command,
        { qos: 0 },
        error => {

            if (error) {
                console.error("Không thể gửi lệnh MQTT:", error);
            }

        }
    );

}


function updateCabinetDisplay(cabinetNumber, isOpen) {
    const statusText =
        document.getElementById(`statusText${cabinetNumber}`);

    const statusDot =
        document.getElementById(`statusDot${cabinetNumber}`);

    const cabinetImage =
        document.getElementById(`cabinetImage${cabinetNumber}`);


    if (
        !statusText ||
        !statusDot ||
        !cabinetImage
    ) {
        return;
    }


    statusText.textContent = isOpen ? "OPEN" : "CLOSED";
    statusDot.classList.toggle("open", isOpen);
    cabinetImage.classList.toggle("open", isOpen);

}


function updateCabinetSwitch(cabinetNumber, isOpen) {

    const switchElement =
        document.getElementById(`switch${cabinetNumber}`);

    if (switchElement) {
        switchElement.checked = isOpen;
    }

}


function handleCabinetStatus(message) {

    const status = message.trim().toUpperCase();
    const match = status.match(/^(?:TU([12])(OPEN|CLOSED|CLOSE)|(OPEN|CLOSED|CLOSE)([12]))$/);

    if (!match) {
        return;
    }

    const cabinetNumber = Number(match[1] || match[4]);
    const state = match[2] || match[3];

    const isOpen = state === "OPEN";

    return { cabinetNumber, isOpen };

}


function connectToHiveMQ() {

    if (!window.mqtt) {
        console.error("Khong tim thay thu vien MQTT");
        return;
    }


    mqttClient = window.mqtt.connect(
        `wss://${MQTT_CONFIG.host}:${MQTT_CONFIG.port}${MQTT_CONFIG.path}`,
        {
            clientId: `smart-cabinet-${Date.now()}`,
            username: MQTT_CONFIG.username,
            password: MQTT_CONFIG.password,
            reconnectPeriod: 5000,
            clean: true
        }
    );


    mqttClient.on("connect", () => {
        const topics = [
            MQTT_CONFIG.statusTopic,
            MQTT_CONFIG.doorTopic,
            MQTT_CONFIG.relayStatusTopic,
            MQTT_CONFIG.encResultTopic
        ];

        mqttClient.subscribe(topics, error => {
            if (error) {
                console.error("Khong the dang ky nhan trang thai MQTT:", error);
                return;
            }

            console.log("Da ket noi HiveMQ va nhan du lieu tu:", topics);
            flushPendingEncryptionRequests();
        });
    });


    mqttClient.on("message", (topic, payload) => {

        const message = typeof payload === "string"
            ? payload
            : new TextDecoder().decode(payload);

        if (topic === MQTT_CONFIG.encResultTopic) {
            saveIncomingCiphertext(message);
            return;
        }

        // Relay nha ra (LOCKED) -> tat het cong tac
        if (
            topic === MQTT_CONFIG.relayStatusTopic &&
            message.trim().toUpperCase() === "LOCKED"
        ) {
            for (let n = 1; n <= DEMO_CABINET_COUNT; n++) {
                updateCabinetSwitch(n, false);
            }
            return;
        }

        const status = handleCabinetStatus(message);

        if (!status) {
            return;
        }

        if (topic === MQTT_CONFIG.relayStatusTopic) {
            updateCabinetSwitch(status.cabinetNumber, status.isOpen);
        } else if (
            topic === MQTT_CONFIG.doorTopic ||
            topic === MQTT_CONFIG.statusTopic
        ) {
            updateCabinetDisplay(status.cabinetNumber, status.isOpen);
        }

    });


    mqttClient.on("error", error => {
        console.error("Loi HiveMQ:", error);
    });

}

async function saveIncomingCiphertext(message) {
    let response;

    try {
        response = JSON.parse(message);
    } catch (error) {
        console.error("MQTT ciphertext phải là JSON hợp lệ:", error);
        return;
    }

    if (!response || typeof response !== "object") {
        console.error("MQTT ciphertext phải là một đối tượng JSON.");
        return;
    }

    if (response.err) {
        showToast("ESP32/FPGA mã hóa thất bại: " + response.err, "error");
        return;
    }

    const uid = typeof response.id === "string" ? response.id.trim() : "";
    const ciphertext = typeof response.c === "string" ? response.c.trim() : "";

    if (!uid || !/^[0-9a-fA-F]{32}$/.test(ciphertext)) {
        console.error("MQTT enc/result cần có id và ciphertext gồm 32 ký tự hex.");
        return;
    }

    try {
        await updateDoc(
            doc(db, "registeredCabinets", uid),
            { ciphertext }
        );

        const card = registeredCards.find(
            item => item.firestoreId === uid
        );

        if (card) {
            card.ciphertext = ciphertext;
            renderCards();
        }

        showToast("Đã cập nhật Ciphertext từ ESP32");
    } catch (error) {
        showFirestoreError("Cập nhật Ciphertext", error);
    }
}

/* =====================================================
   CABINET TOGGLE
===================================================== */

function finishToggle() {

    const switchElement = document.getElementById(
        `switch${selectedCabinet}`
    );


    if (!switchElement) {
        return;
    }


    const isOpen = switchElement.checked;
    const action = isOpen ? "OPEN" : "CLOSE";
    const command = `${action}${selectedCabinet}`;


    publishCabinetCommand(command);


    addHistory(
        `Cabinet ${selectedCabinet}`,
        action,
        "SUCCESS",
        "ADMIN",
        ""
    );


    showToast(
        `Cabinet ${selectedCabinet} đã ${isOpen ? "mở" : "đóng"}`
    );


    renderHistory();

}


/* =====================================================
   ADD HISTORY
===================================================== */

function addHistory(
    cabinet,
    action,
    result,
    source,
    detail
) {

    const now =
        new Date();


    const historyItem = {
        time:
            formatTime(now),

        date:
            getTodayInputDate(),

        cabinet,

        action,

        result,

        source,

        detail

    };


    const historyReference =
        doc(historyCollection);


    historyData.unshift({
        firestoreId: historyReference.id,
        ...historyItem
    });


    const writePromise = setDoc(
        historyReference,
        historyItem
    );

    pendingHistoryWrites.set(
        historyReference.id,
        writePromise
    );

    writePromise.catch(
        error => {
            console.error("Không thể lưu lịch sử:", error);
        }
    ).finally(
        () => {
            pendingHistoryWrites.delete(historyReference.id);
        }
    );

}


async function loadHistory() {

    try {

        const snapshot =
            await getDocs(historyCollection);


        historyData = snapshot.docs
            .map(
                documentSnapshot => {
                    const data = documentSnapshot.data();
                    const legacyFields = [
                        "firestoreId",
                        "id",
                        "createdAt"
                    ];

                    if (legacyFields.some(field => Object.hasOwn(data, field))) {
                        updateDoc(
                            documentSnapshot.ref,
                            Object.fromEntries(
                                legacyFields.map(field => [field, deleteField()])
                            )
                        ).catch(error => {
                            console.error("Không thể xóa field lịch sử cũ:", error);
                        });
                    }

                    return {
                        ...data,
                        firestoreId: documentSnapshot.id
                    };
                }
            )
            .sort(
                (firstItem, secondItem) => {
                    const firstTimestamp =
                        Date.parse(`${firstItem.date || ""}T${firstItem.time || "00:00:00"}`) ||
                        Date.parse(firstItem.createdAt || "") ||
                        0;
                    const secondTimestamp =
                        Date.parse(`${secondItem.date || ""}T${secondItem.time || "00:00:00"}`) ||
                        Date.parse(secondItem.createdAt || "") ||
                        0;

                    return secondTimestamp - firstTimestamp;
                }
            );


        renderHistory();

    } catch (error) {

        console.error("Không thể tải lịch sử:", error);
        showToast(
            "Không thể tải lịch sử từ Firestore",
            "error"
        );

    }

}


async function finishDeleteHistory() {

    const historyId = selectedHistoryId;


    if (!historyId) {
        return;
    }


    try {

        await pendingHistoryWrites.get(historyId);

        await deleteDoc(
            doc(db, "history", historyId)
        );

        historyData = historyData.filter(
            item => item.firestoreId !== historyId
        );

        renderHistory();
        showToast("Đã xóa lịch sử");

    } catch (error) {

        console.error("Không thể xóa lịch sử:", error);
        showToast("Xóa lịch sử thất bại", "error");

    } finally {

        if (selectedHistoryId === historyId) {
            selectedHistoryId = null;
        }

    }

}


/* =====================================================
   RENDER HISTORY
===================================================== */

function renderHistory() {

    const tbody =
        document.getElementById(
            "historyTableBody"
        );


    if (!tbody) {
        return;
    }


    const cabinetFilter =
        document.getElementById(
            "historyCabinet"
        )?.value ||
        "all";


    const dateFilter =
        document.getElementById(
            "historyDate"
        )?.value ||
        getTodayInputDate();


    const filtered =
        historyData.filter(
            item => {

                const actionMatch =
                    item.action === "OPEN"
                    ||
                    item.action === "CLOSE";


                const cabinetMatch =
                    cabinetFilter === "all"
                    ||
                    item.cabinet ===
                        cabinetFilter;


                const dateMatch =
                    item.date ===
                    dateFilter;


                return (
                    actionMatch &&
                    cabinetMatch &&
                    dateMatch
                );

            }
        );


    tbody.innerHTML = "";


    if (
        filtered.length === 0
    ) {

        tbody.innerHTML = `

            <tr>

                <td
                    colspan="7"
                    class="empty"
                >
                    Không có hoạt động nào
                </td>

            </tr>

        `;


        document.getElementById(
            "historyDescription"
        ).textContent =
            `Không có hoạt động trong ngày ${formatDateFromInput(dateFilter)}.`;


        return;

    }


    document.getElementById(
        "historyDescription"
    ).textContent =
        `${filtered.length} hoạt động trong ngày ${formatDateFromInput(dateFilter)}.`;


    filtered.forEach(
        item => {

            const row =
                document.createElement(
                    "tr"
                );


            row.innerHTML = `

                <td>
                    ${escapeHTML(
                        item.time
                    )}
                </td>

                <td>
                    ${escapeHTML(
                        item.cabinet
                    )}
                </td>

                <td>
                    ${escapeHTML(
                        item.action
                    )}
                </td>

                <td>
                    ${escapeHTML(
                        item.result
                    )}
                </td>

                <td>
                    ${escapeHTML(
                        item.source
                    )}
                </td>

                <td>
                    ${escapeHTML(
                        item.detail
                    )}
                </td>

                <td>
                    <button
                        class="table-btn delete-table-btn"
                        data-history-action="delete"
                        data-history-id="${escapeHTML(
                            item.firestoreId || ""
                        )}"
                    >
                        Xóa
                    </button>
                </td>

            `;


            tbody.appendChild(
                row
            );

        }
    );

}


/* =====================================================
   HISTORY BUTTON
===================================================== */

document.getElementById(
    "historyButton"
)?.addEventListener(
    "click",
    renderHistory
);


function updateExportPeriodInputs() {

    const period =
        document.getElementById("exportHistoryPeriod")?.value;

    document.getElementById("exportHistoryDate").hidden =
        period !== "day";
    document.getElementById("exportHistoryMonth").hidden =
        period !== "month";
    document.getElementById("exportHistoryYear").hidden =
        period !== "year";

}


document.getElementById(
    "exportHistoryPeriod"
)?.addEventListener(
    "change",
    updateExportPeriodInputs
);


function getExportDateRange() {

    const period =
        document.getElementById("exportHistoryPeriod").value;

    if (period === "day") {
        const date = document.getElementById("exportHistoryDate").value;
        return date ? { startDate: date, endDate: date, label: date } : null;
    }

    if (period === "month") {
        const month = document.getElementById("exportHistoryMonth").value;

        if (!/^\d{4}-\d{2}$/.test(month)) {
            return null;
        }

        const [year, monthNumber] = month.split("-").map(Number);
        const lastDay = new Date(year, monthNumber, 0).getDate();

        return {
            startDate: `${month}-01`,
            endDate: `${month}-${String(lastDay).padStart(2, "0")}`,
            label: month
        };
    }

    const year = document.getElementById("exportHistoryYear").value;

    if (!/^\d{4}$/.test(year)) {
        return null;
    }

    return {
        startDate: `${year}-01-01`,
        endDate: `${year}-12-31`,
        label: year
    };

}


document.getElementById(
    "exportHistoryBtn"
)?.addEventListener(
    "click",
    () => {

        if (!window.XLSX) {
            showToast("Không tải được thư viện xuất Excel", "error");
            return;
        }

        const dateRange = getExportDateRange();

        if (!dateRange) {
            showToast("Vui lòng chọn ngày, tháng hoặc năm hợp lệ", "error");
            return;
        }

        const cabinetFilter =
            document.getElementById("historyCabinet")?.value || "all";

        const exportItems = historyData
            .filter(item => {
                const inDateRange =
                    item.date >= dateRange.startDate &&
                    item.date <= dateRange.endDate;
                const matchesCabinet =
                    cabinetFilter === "all" || item.cabinet === cabinetFilter;
                const isOpenCloseAction =
                    item.action === "OPEN" || item.action === "CLOSE";

                return inDateRange && matchesCabinet && isOpenCloseAction;
            })
            .map(item => ({
                Ngày: item.date || "",
                Giờ: item.time || "",
                Cabinet: item.cabinet || "",
                Thao_tác: item.action || "",
                Kết_quả: item.result || "",
                Nguồn: item.source || "",
                Chi_tiết: item.detail || ""
            }));

        if (exportItems.length === 0) {
            showToast("Không có lịch sử trong khoảng thời gian đã chọn", "error");
            return;
        }

        const worksheet = window.XLSX.utils.json_to_sheet(exportItems);
        const workbook = window.XLSX.utils.book_new();
        window.XLSX.utils.book_append_sheet(workbook, worksheet, "Lich su tu");

        const safeCabinetName =
            cabinetFilter === "all" ? "tat-ca-tu" : cabinetFilter.toLowerCase().replace(/\s+/g, "-");
        const filename = `lich-su-${safeCabinetName}-${dateRange.label}.xlsx`;

        window.XLSX.writeFile(workbook, filename);
        showToast(`Đã xuất ${exportItems.length} dòng lịch sử`);

    }
);

updateExportPeriodInputs();


document.getElementById(
    "historyTableBody"
)?.addEventListener(
    "click",
    event => {

        const button =
            event.target.closest("button[data-history-action]");


        if (!button) {
            return;
        }


        selectedHistoryId =
            button.dataset.historyId;

        requireAdmin("deleteHistory");

    }
);


/* =====================================================
   LOAD REGISTERED CABINETS
===================================================== */

async function loadRegisteredCabinets() {

    try {

        const snapshot =
            await getDocs(
                registeredCabinetsCollection
            );

        registeredCards = snapshot.docs.map(
            documentSnapshot => {
                const data = documentSnapshot.data();

                return {
                    firestoreId: documentSnapshot.id,
                    ...data,
                    userPin:
                        readLocalUserPin(documentSnapshot.id) ||
                        data.userPin ||
                        data.pin ||
                        "",
                    ciphertext: data.ciphertext ?? ""
                };
            }
        );

        syncCabinetAvailability();
        renderCards();

    } catch (error) {

        showFirestoreError("Đọc danh sách Cabinet", error);

    }

}


loadRegisteredCabinets();


/* =====================================================
   LOGOUT
===================================================== */

document.getElementById(
    "logoutBtn"
)?.addEventListener(
    "click",
    function () {

        const confirmed =
            confirm(
                "Bạn có muốn đăng xuất không?"
            );


        if (!confirmed) {
            return;
        }


        localStorage.removeItem(
            "adminLoggedIn"
        );


        sessionStorage.removeItem(
            "adminLoggedIn"
        );

        sessionStorage.removeItem(
            "cabinetActionsAdminPinVerified"
        );


        localStorage.removeItem(
            "adminEmail"
        );

        localStorage.removeItem(
            "adminDocumentId"
        );


        window.location.replace(
            "login.html"
        );

    }
);


/* =====================================================
   ESC
===================================================== */

document.addEventListener(
    "keydown",
    event => {

        if (
            event.key === "Escape"
        ) {

            closeAllModals();

        }

    }
);


/* =====================================================
   INITIAL
===================================================== */

renderCards();

renderHistory();

loadHistory();

connectToHiveMQ();