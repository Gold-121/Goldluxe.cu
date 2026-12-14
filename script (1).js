import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getFirestore, collection, onSnapshot, addDoc, doc, getDoc, setDoc, serverTimestamp, query, where, getDocs } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";
import { getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";

// ==========================================
// 1. FIREBASE CONFIGURATION & INITIALIZATION
// ==========================================
const firebaseConfig = {
    apiKey: "AIzaSyAvmqGbr-_KjKH66fVMsmQ-8XXe06TNtFw",
    authDomain: "goldluxe-74dae.firebaseapp.com",
    projectId: "goldluxe-74dae",
    storageBucket: "goldluxe-74dae.firebasestorage.app",
    messagingSenderId: "961055064942",
    appId: "1:961055064942:web:3f4c538652c430653df77f",
    measurementId: "G-KM9YT8H01Y"
};

let db = null;
let auth = null;
let isConnected = false;

try {
    const app = initializeApp(firebaseConfig);
    db = getFirestore(app);
    auth = getAuth(app);
    isConnected = true;
    console.log("Gold Luxe: Firebase initialized successfully.");
} catch (err) {
    console.warn("Gold Luxe: Firebase startup fallback mode:", err.message);
}

window.GoldLuxeFirebase = {
    isConnected: isConnected,
    db: db,
    auth: auth,
    
    initStorefrontListeners: function(onProductsChanged, onSettingsChanged) {
        if (!isConnected || !db) return;

        try {
            onSnapshot(collection(db, "products"), (snapshot) => {
                const liveProducts = [];
                snapshot.forEach((docSnap) => {
                    liveProducts.push({ id: docSnap.id, ...docSnap.data() });
                });
                if (onProductsChanged) onProductsChanged(liveProducts);
            }, (err) => console.log("Products listener note:", err.message));
        } catch (e) { console.error(e); }

        try {
            onSnapshot(doc(db, "settings", "general"), (docSnap) => {
                if (docSnap.exists()) {
                    if (onSettingsChanged) onSettingsChanged(docSnap.data());
                }
            }, (err) => console.log("Settings listener note:", err.message));
        } catch (e) { console.error(e); }

        if (auth) {
            onAuthStateChanged(auth, async (user) => {
                window.dispatchEvent(new CustomEvent('goldluxe-auth-changed', { detail: user }));
                if (user) {
                    try {
                        const userDoc = await getDoc(doc(db, "users", user.uid));
                        if (userDoc.exists()) {
                            window.GoldLuxeCachedProfile = userDoc.data();
                        }
                    } catch (err) { console.error(err); }
                } else {
                    window.GoldLuxeCachedProfile = null;
                }
            });
        }
    },

    registerUser: async function(email, password) {
        if (!auth) throw new Error("Auth not initialized");
        const cred = await createUserWithEmailAndPassword(auth, email, password);
        return cred.user;
    },

    loginUser: async function(email, password) {
        if (!auth) throw new Error("Auth not initialized");
        const cred = await signInWithEmailAndPassword(auth, email, password);
        return cred.user;
    },

    logoutUser: async function() {
        if (!auth) return;
        await signOut(auth);
    },

    saveUserProfile: async function(uid, profileData) {
        if (!isConnected || !db) return;
        try {
            await setDoc(doc(db, "users", uid), profileData, { merge: true });
        } catch (e) { console.error(e); }
    },

    createOrder: async function(orderData) {
        if (!isConnected || !db) return { success: false, mode: 'local' };
        try {
            const docRef = await addDoc(collection(db, "orders"), {
                ...orderData,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
                paymentStatus: 'Awaiting Payment',
                fulfillmentStatus: 'Processing'
            });
            return { success: true, id: docRef.id };
        } catch (err) {
            console.error("Firestore order error:", err);
            return { success: false, error: err.message };
        }
    },

    fetchOrder: async function(orderId) {
        if (!isConnected || !db) return null;
        try {
            // First try querying by orderId field (e.g. GL-94021)
            const q = query(collection(db, "orders"), where("orderId", "==", orderId.replace('#', '').trim()));
            const snap = await getDocs(q);
            if (!snap.empty) {
                const firstDoc = snap.docs[0];
                return { id: firstDoc.id, ...firstDoc.data() };
            }
            // Fallback to Firestore document ID
            const docRef = doc(db, "orders", orderId);
            const docSnap = await getDoc(docRef);
            if (docSnap.exists()) {
                return { id: docSnap.id, ...docSnap.data() };
            }
        } catch (e) { console.error("Error fetching order:", e); }
        return null;
    }
};

// ==========================================
// 2. APPLICATION STATE & STOREFRONT LOGIC
// ==========================================
const DEFAULT_PRODUCTS = [
    {
        id: 'prod-001',
        title: 'Royal Crown Solitaire Ring',
        sku: 'GL-RNG-001',
        category: 'Rings',
        karat: '22K',
        weight: 8.5,
        price: 1150.00,
        image: 'https://images.unsplash.com/photo-1605100804763-247f67b3557e?auto=format&fit=crop&w=600&q=80',
        desc: 'Exquisite 22K gold ring hand-carved with traditional royal patterns.',
        sizes: [
            { size: 'Size 5', weight: 3.0, price: 405.00 },
            { size: 'Size 6', weight: 5.0, price: 675.00 },
            { size: 'Size 7', weight: 8.5, price: 1147.50 }
        ]
    }
];

let state = {
    products: [...DEFAULT_PRODUCTS],
    cart: [],
    currentPDP: null,
    currentSelectedSize: null,
    currentSelectedWeight: 0,
    currentSelectedPrice: 0,
    currentUser: null,
    isRegisterMode: false,
    settings: {
        brandName: 'GOLD LUXE',
        logoUrl: '',
        csMessengerLink: 'https://m.me/goldluxejewellery'
    }
};

function normalizeProductVariants(prod) {
    const baseWeight = parseFloat(prod.weight) || 0;
    const basePrice = parseFloat(prod.price) || (baseWeight > 0 ? baseWeight * 135 : 0);

    if (!prod.sizes || (Array.isArray(prod.sizes) && prod.sizes.length === 0)) {
        return [{ size: 'Standard', weight: baseWeight, price: basePrice }];
    }

    if (typeof prod.sizes === 'string') {
        const parts = prod.sizes.split(',').map(s => s.trim()).filter(Boolean);
        if (parts.length === 0) return [{ size: 'Standard', weight: baseWeight, price: basePrice }];
        return parts.map(s => ({ size: s, weight: baseWeight, price: basePrice }));
    }

    if (Array.isArray(prod.sizes)) {
        return prod.sizes.map(item => {
            if (typeof item === 'object' && item !== null) {
                const w = parseFloat(item.weight) || baseWeight;
                const p = parseFloat(item.price) || basePrice || (w * 135);
                return { size: item.size || 'Standard', weight: w, price: p };
            }
            return { size: String(item), weight: baseWeight, price: basePrice };
        });
    }

    return [{ size: 'Standard', weight: baseWeight, price: basePrice }];
}

function initApp() {
    if (window.GoldLuxeFirebase && window.GoldLuxeFirebase.isConnected) {
        window.GoldLuxeFirebase.initStorefrontListeners((liveProducts) => {
            if (liveProducts && liveProducts.length > 0) {
                state.products = liveProducts;
            } else {
                state.products = [...DEFAULT_PRODUCTS];
            }
            renderFeaturedProducts();
            renderCatalogProducts();
        }, (liveSettings) => {
            if (liveSettings) {
                state.settings = { ...state.settings, ...liveSettings };
                applyGlobalSettings();
            }
        });
    }

    renderFeaturedProducts();
    renderCatalogProducts();
    updateCartUI();
    applyGlobalSettings();
}

window.addEventListener('goldluxe-auth-changed', (e) => {
    state.currentUser = e.detail;
    updateAuthNavUI();
});

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
} else {
    initApp();
}

function applyGlobalSettings() {
    if (state.settings.brandName) {
        const heading = document.getElementById('brand-title-heading');
        if (heading) heading.innerText = state.settings.brandName;
        const footerTitle = document.getElementById('footer-brand-title');
        if (footerTitle) footerTitle.innerText = state.settings.brandName;
    }
    if (state.settings.csMessengerLink) {
        let link = state.settings.csMessengerLink.trim();
        if (link && !link.startsWith('http://') && !link.startsWith('https://')) {
            link = 'https://' + link;
        }
        const msgLink = document.getElementById('cs-messenger-link');
        if (msgLink) msgLink.href = link;
        const footerLink = document.getElementById('footer-cs-link');
        if (footerLink) footerLink.href = link;
        const heroCsBtn = document.getElementById('hero-cs-btn');
        if (heroCsBtn) heroCsBtn.href = link;
    }
}

function showView(viewId) {
    document.querySelectorAll('.view-section').forEach(sec => sec.classList.add('hidden'));
    const target = document.getElementById(viewId);
    if (target) {
        target.classList.remove('hidden');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        if (viewId === 'account-view') {
            loadCustomerAccountOrders();
        }
    }
}

function toggleMobileMenu() {
    const menu = document.getElementById('mobile-nav-menu');
    if (menu) menu.classList.toggle('hidden');
}

function prepareCheckoutView() {
    if (window.GoldLuxeCachedProfile) {
        const p = window.GoldLuxeCachedProfile;
        if (p.fullName) document.getElementById('cust-full-name').value = p.fullName;
        if (p.address) document.getElementById('cust-address').value = p.address;
        if (p.phone) document.getElementById('cust-phone').value = p.phone;
        if (p.email) document.getElementById('cust-email').value = p.email;
    } else if (state.currentUser) {
        document.getElementById('cust-email').value = state.currentUser.email || '';
    }
    showView('checkout-view');
}

function updateAuthNavUI() {
    const btn = document.getElementById('nav-auth-btn');
    const heroBtn = document.getElementById('hero-auth-or-orders-btn');
    if (state.currentUser) {
        if (btn) {
            btn.innerHTML = `<i class="fa-solid fa-user-check mr-1"></i> Account`;
            btn.onclick = () => showView('account-view');
        }
        if (heroBtn) {
            heroBtn.innerHTML = `<i class="fa-solid fa-box-open mr-1"></i> My order`;
            heroBtn.onclick = () => showView('account-view');
        }
    } else {
        if (btn) {
            btn.innerHTML = `<i class="fa-solid fa-user mr-1"></i> Login`;
            btn.onclick = openAuthModal;
        }
        if (heroBtn) {
            heroBtn.innerHTML = `<i class="fa-solid fa-user-lock mr-1"></i> Login / Sign up`;
            heroBtn.onclick = openAuthModal;
        }
    }
}

function openAuthModal() {
    state.isRegisterMode = false;
    document.getElementById('auth-modal-title').innerText = 'Customer Login';
    document.getElementById('auth-submit-btn').innerText = 'Log In';
    document.getElementById('auth-switch-mode-txt').innerText = 'Need an account? Register here';
    document.getElementById('auth-modal').classList.remove('hidden');
}

function closeAuthModal() {
    document.getElementById('auth-modal').classList.add('hidden');
}

function toggleAuthMode() {
    state.isRegisterMode = !state.isRegisterMode;
    if (state.isRegisterMode) {
        document.getElementById('auth-modal-title').innerText = 'Create Customer Account';
        document.getElementById('auth-submit-btn').innerText = 'Register & Sign In';
        document.getElementById('auth-switch-mode-txt').innerText = 'Already have an account? Log in here';
    } else {
        document.getElementById('auth-modal-title').innerText = 'Customer Login';
        document.getElementById('auth-submit-btn').innerText = 'Log In';
        document.getElementById('auth-switch-mode-txt').innerText = 'Need an account? Register here';
    }
}

async function handleAuthSubmit(e) {
    e.preventDefault();
    const email = document.getElementById('auth-email').value;
    const pass = document.getElementById('auth-password').value;

    try {
        if (window.GoldLuxeFirebase && window.GoldLuxeFirebase.isConnected) {
            if (state.isRegisterMode) {
                await window.GoldLuxeFirebase.registerUser(email, pass);
                alert("Account created and logged in successfully!");
            } else {
                await window.GoldLuxeFirebase.loginUser(email, pass);
                alert("Logged in successfully!");
            }
            closeAuthModal();
            showView('account-view');
        } else {
            alert("Firebase Auth is offline in fallback mode.");
        }
    } catch (err) {
        alert("Authentication error: " + err.message);
    }
}

async function logoutCustomer() {
    if (window.GoldLuxeFirebase && window.GoldLuxeFirebase.isConnected) {
        await window.GoldLuxeFirebase.logoutUser();
        showView('home-view');
    }
}

async function loadCustomerAccountOrders() {
    const container = document.getElementById('account-orders-list');
    const emailEl = document.getElementById('account-user-email');
    if (!state.currentUser) {
        container.innerHTML = `<p class="text-xs text-stone-400">Please log in to view your orders.</p>`;
        return;
    }
    emailEl.innerText = `Logged in as: ${state.currentUser.email}`;
    container.innerHTML = `<p class="text-xs text-stone-400">Fetching your orders...</p>`;

    try {
        if (window.GoldLuxeFirebase && window.GoldLuxeFirebase.isConnected) {
            const q = query(collection(window.GoldLuxeFirebase.db, "orders"), where("email", "==", state.currentUser.email));
            const snapshot = await getDocs(q);
            const userOrders = [];
            snapshot.forEach(docSnap => userOrders.push({ id: docSnap.id, ...docSnap.data() }));

            if (userOrders.length === 0) {
                container.innerHTML = `<p class="text-xs text-stone-400">You have no order history yet.</p>`;
                return;
            }

            container.innerHTML = userOrders.map(o => `
                <div class="bg-onyx-950 p-4 rounded-lg border border-onyx-800 space-y-3">
                    <div class="flex justify-between items-center text-xs">
                        <span class="text-gold-300 font-mono font-bold">Order Ref: #${o.orderId || o.id}</span>
                        <div class="flex items-center space-x-2">
                            <span class="px-2 py-0.5 rounded bg-emerald-950 text-emerald-300 border border-emerald-500/30">${o.paymentStatus || 'Awaiting Payment'}</span>
                            ${(o.trackingLink || o.trackingImage) ? `<button onclick="toggleOrderTrackingBox('${o.id}')" class="px-2.5 py-1 bg-blue-600 hover:bg-blue-500 text-white font-bold uppercase text-[10px] rounded shadow transition-all">Track Order</button>` : `<span class="text-[10px] text-stone-500 italic">No Tracking Yet</span>`}
                        </div>
                    </div>
                    <div class="text-xs text-stone-300">
                        <div><strong>Items:</strong> ${(o.items || []).map(i => `${i.title} (${i.size}, ${i.weight}g)`).join(', ')}</div>
                        <div><strong>Total:</strong> $${(o.total || 0).toLocaleString()}</div>
                        <div><strong>Shipping Address:</strong> ${o.shippingAddress}</div>
                    </div>
                    ${(o.trackingLink || o.trackingImage) ? `
                    <div id="tracking-box-${o.id}" class="hidden mt-3 pt-3 border-t border-onyx-800 space-y-3 text-center">
                        ${o.trackingImage ? `<div class="max-w-xs mx-auto"><img src="${o.trackingImage}" alt="Shipping Receipt & Box" class="w-full h-48 object-cover rounded border border-gold-500/30 shadow-md"></div>` : ''}
                        ${o.trackingLink ? `<div><a href="${o.trackingLink.startsWith('http') ? o.trackingLink : 'https://' + o.trackingLink}" target="_blank" rel="noopener noreferrer" class="inline-block px-6 py-2.5 bg-gradient-to-r from-gold-500 to-gold-600 hover:from-gold-400 hover:to-gold-500 text-onyx-950 font-bold uppercase text-xs tracking-wider rounded shadow-lg transition-all">Track Package</a></div>` : ''}
                    </div>
                    ` : ''}
                </div>
            `).join('');
        }
    } catch (err) {
        container.innerHTML = `<p class="text-xs text-red-400">Could not load orders: ${err.message}</p>`;
    }
}

function toggleOrderTrackingBox(id) {
    const box = document.getElementById(`tracking-box-${id}`);
    if (box) {
        box.classList.toggle('hidden');
    }
}

function copyConfirmedOrderId() {
    const orderIdText = document.getElementById('confirmed-order-id').innerText.replace('#', '').trim();
    navigator.clipboard.writeText(orderIdText).then(() => {
        const btnTexts = document.querySelectorAll('#copy-btn-text, .fa-regular.fa-copy + span');
        btnTexts.forEach(el => el.innerText = 'Copied!');
        setTimeout(() => {
            btnTexts.forEach(el => el.innerText = 'Copy Order Number');
        }, 2000);
    }).catch(err => {
        console.error('Failed to copy text: ', err);
    });
}

function buildProductCardHTML(p, prefix) {
    const sizes = normalizeProductVariants(p);
    const defaultVariant = sizes[0];

    return `
    <div class="bg-onyx-900 border border-gold-500/20 rounded-xl overflow-hidden group hover:border-gold-500/50 transition-all flex flex-col justify-between">
        <div>
            <div class="aspect-square bg-onyx-950 overflow-hidden relative cursor-pointer" onclick="openPDP('${p.id}')">
                <img src="${p.image || 'https://images.unsplash.com/photo-1605100804763-247f67b3557e?auto=format&fit=crop&w=600&q=80'}" alt="${p.title}" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500">
                <div class="absolute top-3 left-3">
                    <span class="bg-onyx-950/90 text-gold-400 text-[10px] uppercase font-bold px-2 py-0.5 rounded border border-gold-500/30">${p.karat} Gold</span>
                </div>
            </div>
            <div class="p-5">
                <h3 onclick="openPDP('${p.id}')" class="font-serif text-xl text-ivory-100 hover:text-gold-300 cursor-pointer line-clamp-1">${p.title}</h3>
                <div class="flex flex-wrap items-center gap-2 my-3 text-[11px] text-stone-300">
                    <span class="bg-onyx-950 px-2.5 py-1 rounded border border-onyx-800"><i class="fa-solid fa-scale-balanced text-gold-400 mr-1"></i> <span id="${prefix}-weight-${p.id}">${defaultVariant.weight}g</span></span>
                    <span class="bg-onyx-950 px-2.5 py-1 rounded border border-onyx-800"><i class="fa-solid fa-gem text-gold-400 mr-1"></i> ${p.karat}</span>
                </div>
                <div class="mb-4">
                    <label class="block text-[10px] uppercase tracking-wider text-stone-400 mb-1">Select Size & Gram:</label>
                    <select id="${prefix}-size-select-${p.id}" onchange="updateVariantDisplay('${p.id}', '${prefix}')" class="w-full bg-onyx-950 border border-onyx-800 rounded px-2.5 py-2 text-xs text-ivory-100 focus:outline-none">
                        ${sizes.map(s => `<option value="${s.size}" data-weight="${s.weight}" data-price="${s.price || s.weight * 135}">${s.size}</option>`).join('')}
                    </select>
                </div>
            </div>
        </div>
        <div class="p-5 pt-0 border-t border-onyx-800/50 mt-auto">
            <div class="flex justify-between items-center pt-3">
                <span id="${prefix}-price-${p.id}" class="font-serif text-xl text-gold-400 font-semibold">$${defaultVariant.price.toLocaleString(undefined, {minimumFractionDigits: 2})}</span>
                <button onclick="addCardToCart('${p.id}', '${prefix}')" class="px-4 py-2 bg-gold-500 hover:bg-gold-400 text-onyx-950 font-bold text-xs uppercase rounded">Add to Bag</button>
            </div>
        </div>
    </div>`;
}

function renderFeaturedProducts() {
    const container = document.getElementById('featured-products-grid');
    if (!container) return;
    const featured = state.products.slice(0, 6);
    container.innerHTML = featured.map(p => buildProductCardHTML(p, 'feat')).join('');
}

function renderCatalogProducts(productsToRender = state.products) {
    const container = document.getElementById('catalog-products-grid');
    if (!container) return;

    if (productsToRender.length === 0) {
        container.innerHTML = `<div class="col-span-full text-center py-12 text-stone-400">No fine pieces available.</div>`;
        return;
    }

    container.innerHTML = productsToRender.map(p => buildProductCardHTML(p, 'card')).join('');
}

function updateVariantDisplay(prodId, prefix) {
    const select = document.getElementById(`${prefix}-size-select-${prodId}`);
    if (!select) return;
    const selectedOpt = select.options[select.selectedIndex];
    const weight = parseFloat(selectedOpt.getAttribute('data-weight')) || 0;
    const price = parseFloat(selectedOpt.getAttribute('data-price')) || 0;

    const weightEl = document.getElementById(`${prefix}-weight-${prodId}`);
    const priceEl = document.getElementById(`${prefix}-price-${prodId}`);
    if (weightEl) weightEl.innerText = `${weight}g`;
    if (priceEl) priceEl.innerText = `$${price.toLocaleString(undefined, {minimumFractionDigits: 2})}`;
}

function addCardToCart(prodId, prefix = 'card') {
    if (!state.currentUser) {
        alert("Please log in or create an account to add items to your shopping bag.");
        openAuthModal();
        return;
    }
    const prod = state.products.find(p => p.id === prodId);
    if (!prod) return;

    const sizes = normalizeProductVariants(prod);
    const select = document.getElementById(`${prefix}-size-select-${prodId}`);
    let chosenSize = sizes[0].size;
    let chosenWeight = sizes[0].weight;
    let chosenPrice = sizes[0].price;

    if (select) {
        const selectedOpt = select.options[select.selectedIndex];
        chosenSize = selectedOpt.value;
        chosenWeight = parseFloat(selectedOpt.getAttribute('data-weight')) || chosenWeight;
        chosenPrice = parseFloat(selectedOpt.getAttribute('data-price')) || chosenPrice;
    }

    const cartItem = {
        id: `${prod.id}-${chosenSize}`,
        prodId: prod.id,
        title: prod.title,
        size: chosenSize,
        weight: chosenWeight,
        karat: prod.karat,
        price: chosenPrice,
        image: prod.image,
        quantity: 1
    };

    const existing = state.cart.find(i => i.id === cartItem.id);
    if (existing) existing.quantity += 1;
    else state.cart.push(cartItem);

    updateCartUI();
    openCartDrawer();
}

function openPDP(prodId) {
    const prod = state.products.find(p => p.id === prodId);
    if (!prod) return;
    state.currentPDP = prod;

    const sizes = normalizeProductVariants(prod);
    
    document.getElementById('pdp-main-image').src = prod.image || 'https://images.unsplash.com/photo-1605100804763-247f67b3557e?auto=format&fit=crop&w=600&q=80';
    document.getElementById('pdp-category-badge').innerText = prod.category || 'Fine Gold';
    document.getElementById('pdp-title').innerText = prod.title;
    document.getElementById('pdp-sku').innerText = `SKU: ${prod.sku}`;
    document.getElementById('pdp-desc').innerText = prod.desc || `Handcrafted ${prod.karat} gold fine jewellery piece.`;
    document.getElementById('pdp-karat-spec').innerText = `${prod.karat} Gold`;

    const select = document.getElementById('pdp-size-select');
    select.innerHTML = sizes.map(s => `<option value="${s.size}" data-weight="${s.weight}" data-price="${s.price}">Size: ${s.size} - ${s.weight} Grams ($${s.price.toLocaleString()})</option>`).join('');

    onPDPSizeChange();
    showView('product-detail-view');
}

function onPDPSizeChange() {
    if (!state.currentPDP) return;
    const select = document.getElementById('pdp-size-select');
    const selectedOpt = select.options[select.selectedIndex];
    
    state.currentSelectedSize = selectedOpt.value;
    state.currentSelectedWeight = parseFloat(selectedOpt.getAttribute('data-weight')) || 0;
    state.currentSelectedPrice = parseFloat(selectedOpt.getAttribute('data-price')) || 0;

    document.getElementById('pdp-weight-spec').innerText = `${state.currentSelectedWeight} Grams`;
    document.getElementById('pdp-price').innerText = `$${state.currentSelectedPrice.toLocaleString(undefined, {minimumFractionDigits: 2})}`;
}

function addCurrentPDPToCart() {
    if (!state.currentUser) {
        alert("Please log in or create an account to add items to your shopping bag.");
        openAuthModal();
        return;
    }
    if (!state.currentPDP) return;
    const cartItem = {
        id: `${state.currentPDP.id}-${state.currentSelectedSize}`,
        prodId: state.currentPDP.id,
        title: state.currentPDP.title,
        size: state.currentSelectedSize,
        weight: state.currentSelectedWeight,
        karat: state.currentPDP.karat,
        price: state.currentSelectedPrice,
        image: state.currentPDP.image,
        quantity: 1
    };

    const existing = state.cart.find(i => i.id === cartItem.id);
    if (existing) existing.quantity += 1;
    else state.cart.push(cartItem);

    updateCartUI();
    openCartDrawer();
}

function updateCartUI() {
    const countBadge = document.getElementById('cart-badge-count');
    const totalItems = state.cart.reduce((sum, item) => sum + item.quantity, 0);
    if (countBadge) countBadge.innerText = totalItems;

    const cartDrawerItems = document.getElementById('cart-drawer-items');
    const subtotalEl = document.getElementById('cart-drawer-subtotal');
    const checkoutSummaryItems = document.getElementById('checkout-summary-items');
    const subtotal = state.cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);

    if (subtotalEl) subtotalEl.innerText = `$${subtotal.toLocaleString(undefined, {minimumFractionDigits: 2})}`;

    if (cartDrawerItems) {
        cartDrawerItems.innerHTML = state.cart.length === 0 ? `<p class="text-xs text-stone-400 text-center py-6">Your shopping bag is empty.</p>` : state.cart.map(item => `
            <div class="flex items-center space-x-4 bg-onyx-950 p-3 rounded border border-onyx-800">
                <img src="${item.image}" class="w-12 h-12 object-cover rounded">
                <div class="flex-grow">
                    <h4 class="text-xs text-ivory-100 font-medium">${item.title}</h4>
                    <div class="text-[10px] text-stone-400">Size: <span class="text-gold-300 font-semibold">${item.size}</span> | ${item.weight}g (${item.karat})</div>
                    <span class="text-xs text-gold-400 font-semibold">$${item.price.toLocaleString()} x ${item.quantity}</span>
                </div>
            </div>
        `).join('');
    }

    if (checkoutSummaryItems) {
        checkoutSummaryItems.innerHTML = state.cart.map(item => `
            <div class="flex justify-between text-xs text-stone-300 border-b border-onyx-950 pb-2">
                <div>
                    <div>${item.title} (x${item.quantity})</div>
                    <div class="text-[10px] text-stone-400">Size: ${item.size} (${item.weight}g)</div>
                </div>
                <span class="text-gold-400 font-mono">$${(item.price * item.quantity).toLocaleString()}</span>
            </div>
        `).join('');
        document.getElementById('checkout-subtotal').innerText = `$${subtotal.toLocaleString(undefined, {minimumFractionDigits: 2})}`;
        document.getElementById('checkout-total').innerText = `$${subtotal.toLocaleString(undefined, {minimumFractionDigits: 2})}`;
    }
}

function openCartDrawer() { document.getElementById('cart-drawer').classList.remove('hidden'); }
function closeCartDrawer() { document.getElementById('cart-drawer').classList.add('hidden'); }

function filterCategory(cat) {
    const filtered = cat === 'All' ? state.products : state.products.filter(p => (p.category || '').toLowerCase().includes(cat.toLowerCase()));
    renderCatalogProducts(filtered);
}

function handleCheckoutSubmit(e) {
    e.preventDefault();
    if (state.cart.length === 0) { alert("Cart is empty!"); return; }

    const orderId = 'GL-' + Math.floor(10000 + Math.random() * 90000);
    const fullName = document.getElementById('cust-full-name').value;
    const address = document.getElementById('cust-address').value;
    const phone = document.getElementById('cust-phone').value;
    const email = document.getElementById('cust-email').value;

    const orderPayload = {
        orderId: orderId,
        clientName: fullName,
        shippingAddress: address,
        phone: phone,
        email: email,
        items: [...state.cart],
        total: state.cart.reduce((sum, item) => sum + (item.price * item.quantity), 0)
    };

    // 1. INSTANT UI RESPONSE: Show confirmation & clear cart immediately
    document.getElementById('confirmed-order-id').innerText = `#${orderId}`;
    state.cart = [];
    updateCartUI();
    showView('confirmation-view');

    // 2. BACKGROUND SYNC: Run Firebase and EmailJS asynchronously without blocking UI
    if (window.GoldLuxeFirebase && window.GoldLuxeFirebase.isConnected) {
        window.GoldLuxeFirebase.createOrder(orderPayload).catch(err => console.error("Order sync error:", err));
        if (state.currentUser) {
            window.GoldLuxeFirebase.saveUserProfile(state.currentUser.uid, { fullName, address, phone, email }).catch(err => console.error("Profile sync error:", err));
        }
    }

    if (typeof emailjs !== 'undefined') {
        emailjs.send("service_movohyf", "template_o0ldaw6", {
            to_email: email,
            customer_name: fullName,
            order_id: orderId,
            total_amount: `$${orderPayload.total.toLocaleString()}`,
            shipping_address: address
        }).catch(function(error) {
            console.error('Failed to send confirmation email:', error);
        });
    }
}

async function lookupOrderTracker() {
    const input = document.getElementById('track-order-input').value.trim();
    const box = document.getElementById('tracker-result-box');
    if (!input) return;

    box.classList.remove('hidden');
    box.innerHTML = `<p class="text-xs text-stone-400">Searching...</p>`;

    let order = null;
    if (window.GoldLuxeFirebase && window.GoldLuxeFirebase.isConnected) {
        order = await window.GoldLuxeFirebase.fetchOrder(input);
    }

    if (order) {
        box.innerHTML = `
            <div class="border-b border-onyx-800 pb-3 flex justify-between items-center">
                <span class="font-serif text-gold-300 text-lg">Order Ref: #${order.orderId || order.id}</span>
                <span class="px-2 py-0.5 rounded text-[10px] bg-emerald-950 text-emerald-300">${order.paymentStatus || 'Awaiting Payment'}</span>
            </div>
            <div class="text-xs space-y-1 text-stone-300">
                <div><strong>Client:</strong> ${order.clientName}</div>
                <div><strong>Email:</strong> ${order.email}</div>
                <div><strong>Phone:</strong> ${order.phone}</div>
                <div><strong>Status:</strong> ${order.fulfillmentStatus || 'Processing'}</div>
            </div>
            ${(order.trackingLink || order.trackingImage) ? `
            <div class="mt-4 pt-4 border-t border-onyx-800 space-y-3 text-center">
                ${order.trackingImage ? `<div class="max-w-xs mx-auto"><img src="${order.trackingImage}" alt="Shipping Receipt & Box" class="w-full h-48 object-cover rounded border border-gold-500/30 shadow-md"></div>` : ''}
                ${order.trackingLink ? `<div><a href="${order.trackingLink.startsWith('http') ? order.trackingLink : 'https://' + order.trackingLink}" target="_blank" rel="noopener noreferrer" class="inline-block px-6 py-2.5 bg-gradient-to-r from-gold-500 to-gold-600 hover:from-gold-400 hover:to-gold-500 text-onyx-950 font-bold uppercase text-xs tracking-wider rounded shadow-lg transition-all">Track Package</a></div>` : ''}
            </div>
            ` : '<div class="text-xs text-stone-500 italic mt-2">No tracking picture or link available yet.</div>'}
        `;
    } else {
        box.innerHTML = `<p class="text-xs text-amber-400">Order #${input} is confirmed under processing or not found.</p>`;
    }
}

// ==========================================
// 3. EXPOSE FUNCTIONS GLOBALLY FOR INLINE HTML HANDLERS
// ==========================================
window.showView = showView;
window.toggleMobileMenu = toggleMobileMenu;
window.prepareCheckoutView = prepareCheckoutView;
window.openAuthModal = openAuthModal;
window.closeAuthModal = closeAuthModal;
window.toggleAuthMode = toggleAuthMode;
window.handleAuthSubmit = handleAuthSubmit;
window.logoutCustomer = logoutCustomer;
window.toggleOrderTrackingBox = toggleOrderTrackingBox;
window.copyConfirmedOrderId = copyConfirmedOrderId;
window.updateVariantDisplay = updateVariantDisplay;
window.addCardToCart = addCardToCart;
window.openPDP = openPDP;
window.onPDPSizeChange = onPDPSizeChange;
window.addCurrentPDPToCart = addCurrentPDPToCart;
window.openCartDrawer = openCartDrawer;
window.closeCartDrawer = closeCartDrawer;
window.filterCategory = filterCategory;
window.handleCheckoutSubmit = handleCheckoutSubmit;
window.lookupOrderTracker = lookupOrderTracker;
