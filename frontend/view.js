import { formatEther } from "./ethers.js";
import { ipfsUrl } from "./ipfsHelper.js";

export const BookingStatus = Object.freeze({
    Booked: 0n,
    InUse: 1n,
    ReturnReported: 2n,
    Disputed: 3n,
    Resolved: 4n,
    Cancelled: 5n,
    Expired: 6n,
});
const statusLabels = ["Booked", "In use", "Return reported", "Disputed", "Resolved", "Cancelled", "Expired"];
const bookingActionLabels = {
    pickup: "Confirm pickup",
    cancel: "Cancel booking",
    expire: "Expire booking",
    return: "Report return",
    approve: "Approve return",
    dispute: "Open dispute",
    resolve: "Resolve dispute",
};

export const sameAccount = (a, b) => Boolean(a && b && a.toLowerCase() === b.toLowerCase());
export const formatEth = (wei) => `${formatEther(wei)} ETH`;
export const shortAddress = (address) => `${address.slice(0, 6)}…${address.slice(-4)}`;

export function bookingActions(booking, wallet, now) {
    if (!wallet.ready) return [];
    if (wallet.isCoordinator) return booking.status === BookingStatus.Disputed ? ["resolve"] : [];
    const isBorrower = sameAccount(wallet.account, booking.borrower);
    const isOwner = sameAccount(wallet.account, booking.owner);
    if (!isBorrower && !isOwner) return [];

    switch (booking.status) {
        case BookingStatus.Booked:
            if (now >= booking.pickupDeadline) return ["expire"];
            return isBorrower ? ["pickup", "cancel"] : [];
        case BookingStatus.InUse:
            if (isBorrower) return ["return"];
            return now > booking.returnDeadline ? ["dispute"] : [];
        case BookingStatus.ReturnReported:
            return isOwner ? ["approve", "dispute"] : ["dispute"];
        default:
            return [];
    }
}

function node(tag, text, className) {
    const result = document.createElement(tag);
    if (text) result.textContent = text;
    if (className) result.className = className;
    return result;
}

function facts(items) {
    const list = node("dl", "", "facts");
    for (const [label, value, title] of items) {
        const item = node("div");
        const detail = node("dd", value);
        if (label === "Required escrow") detail.className = "escrow-total";
        if (title) detail.title = title;
        item.append(node("dt", label), detail);
        list.append(item);
    }
    return list;
}

function card(title, status, warning) {
    const article = node("article", "", "card");
    const body = node("div", "", "card-body");
    const heading = node("div", "", "card-heading");
    const chip = node("span", status, "status-chip");
    chip.dataset.status = status.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    if (warning) chip.dataset.tone = "warning";
    heading.append(node("h3", title), chip);
    body.append(heading);
    article.append(body);
    return { article, body };
}

function ipfsLink(cid, label) {
    const url = ipfsUrl(cid);
    if (!url) return null;
    const anchor = node("a", label);
    anchor.href = url;
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    anchor.title = cid;
    return anchor;
}

function ipfsImage(cid, alt, className) {
    const url = ipfsUrl(cid);
    if (!url) return null;
    const image = node("img", "", className);
    image.loading = "lazy";
    image.alt = alt;
    image.role = "link";
    image.tabIndex = 0;
    image.title = "Open image on IPFS";
    image.src = url;
    image.addEventListener("click", () => window.open(url, "_blank", "noopener,noreferrer"));
    image.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        window.open(url, "_blank", "noopener,noreferrer");
    });
    image.addEventListener("error", () => image.remove(), { once: true });
    return image;
}

function actionButton(action, id, label, isPrimary, busy) {
    const button = node("button", label, `button ${isPrimary ? "primary" : "outline"}`);
    button.type = "button";
    button.dataset.action = action;
    button.dataset.id = id;
    button.disabled = busy;
    return button;
}

export function canBook(listing, wallet) {
    return wallet.ready && wallet.registered && !sameAccount(wallet.account, listing.owner) && listing.status === 0n;
}

export function renderListings(listings, metadata, wallet, busy) {
    return listings.map((listing) => {
        const details = metadata.get(listing.ipfsDetailsCID);
        const title = details?.title || `Equipment #${listing.listingId}`;
        const available = listing.status === 0n;
        const { article, body } = card(title, available ? "Available" : "Unavailable", !available);
        article.dataset.listing = listing.listingId;

        const image = ipfsImage(details?.photoCID, `${title} condition photo`, "card-photo");
        if (image) article.prepend(image);
        if (details?.description) body.append(node("p", details.description, "muted"));
        body.append(facts([
            ["Listing", `#${listing.listingId}`],
            ["Owner", shortAddress(listing.owner), listing.owner],
            ["Rental fee", formatEth(listing.rentalFee)],
            ["Deposit", formatEth(listing.deposit)],
        ]));

        const actions = node("div", "", "card-actions");
        if (canBook(listing, wallet)) actions.append(actionButton("book", listing.listingId, "Book equipment", true, busy));
        const source = ipfsLink(listing.ipfsDetailsCID, "IPFS details");
        if (source) actions.append(source);
        body.append(actions);
        return article;
    });
}

function formatDeadline(seconds) {
    const date = new Date(Number(seconds) * 1000);
    return Number.isNaN(date.getTime()) ? seconds.toString() : date.toLocaleString();
}

export function renderBookings(bookings, wallet, now, busy) {
    return bookings.map((booking) => {
        const status = statusLabels[Number(booking.status)];
        const { article, body } = card(`Booking #${booking.bookingId}`, status, booking.status === BookingStatus.Disputed);
        article.dataset.booking = booking.bookingId;
        body.append(facts([
            ["Listing", `#${booking.listingId}`],
            ["Required escrow", formatEth(booking.rentalFee + booking.deposit)],
            ["Owner", shortAddress(booking.owner), booking.owner],
            ["Borrower", shortAddress(booking.borrower), booking.borrower],
            ["Rental fee", formatEth(booking.rentalFee)],
            ["Deposit", formatEth(booking.deposit)],
            ["Pickup deadline", formatDeadline(booking.pickupDeadline)],
            ["Return deadline", formatDeadline(booking.returnDeadline)],
        ]));
        if (booking.status === BookingStatus.Disputed) {
            body.append(node("p", booking.returnReported ? "Post-return dispute" : "Non-return dispute", "muted"));
        }
        const actions = node("div", "", "card-actions");
        for (const action of bookingActions(booking, wallet, now)) {
            actions.append(actionButton(action, booking.bookingId, bookingActionLabels[action], action !== "cancel", busy));
        }
        for (const [cid, label] of [[booking.ipfsReturnCID, "Return proof"], [booking.ipfsEvidenceCID, "Dispute evidence"]]) {
            const proof = ipfsLink(cid, label);
            if (proof) actions.append(proof);
        }
        body.append(actions);
        return article;
    });
}

export function showCards(container, cards, emptyMessage) {
    container.replaceChildren(...(cards.length ? cards : [node("p", emptyMessage, "empty")]));
    container.setAttribute("aria-busy", "false");
}

function fileSizeLabel(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function clearFilePreview(input) {
    const previewUrl = input && previewUrls.get(input);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    if (input) previewUrls.delete(input);
    const preview = input?.closest(".file-picker")?.querySelector("[data-file-preview]");
    if (preview) {
        preview.removeAttribute("src");
        preview.hidden = true;
    }
}

const previewUrls = new Map();

if (typeof document !== "undefined") {
    document.addEventListener("change", (event) => {
        const input = event.target;
        if (!(input instanceof HTMLInputElement) || !input.matches("input[type='file'][data-file-picker]")) return;

        clearFilePreview(input);
        const field = input.closest(".file-picker");
        const feedback = field?.querySelector("[data-file-feedback]");
        const file = input.files?.[0];
        if (!feedback) return;
        if (!file) {
            input.setCustomValidity("");
            input.removeAttribute("aria-invalid");
            feedback.textContent = "No file selected.";
            return;
        }

        const acceptsPdf = input.accept.split(",").some((type) => type.trim() === "application/pdf");
        const isImage = file.type.toLowerCase().startsWith("image/");
        let error = "";
        if (!file.size) error = "Choose a non-empty file.";
        else if (file.size > 10 * 1024 * 1024) error = "Choose a file no larger than 10 MB.";
        else if (!isImage && !(acceptsPdf && file.type.toLowerCase() === "application/pdf")) {
            error = acceptsPdf ? "Choose an image or PDF file." : "Choose an image file.";
        }

        input.setCustomValidity(error);
        if (error) {
            input.setAttribute("aria-invalid", "true");
            feedback.textContent = error;
            return;
        }
        input.removeAttribute("aria-invalid");
        feedback.textContent = `${file.name} · ${fileSizeLabel(file.size)} · pinned to public IPFS when submitted`;
        if (isImage) {
            const preview = field.querySelector("[data-file-preview]");
            if (preview) {
                const previewUrl = URL.createObjectURL(file);
                previewUrls.set(input, previewUrl);
                preview.src = previewUrl;
                preview.hidden = false;
            }
        }
    });

    document.getElementById("action-dialog")?.addEventListener("close", () => {
        for (const [input, previewUrl] of previewUrls) {
            URL.revokeObjectURL(previewUrl);
            const preview = input.closest(".file-picker")?.querySelector("[data-file-preview]");
            if (preview) {
                preview.removeAttribute("src");
                preview.hidden = true;
            }
        }
        previewUrls.clear();
    });

    const avatar = document.getElementById("avatar");
    const openAvatar = () => {
        if (avatar?.hidden || !avatar?.getAttribute("src")) return;
        window.open(avatar.src, "_blank", "noopener,noreferrer");
    };
    avatar?.addEventListener("click", openAvatar);
    avatar?.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        openAvatar();
    });
}
