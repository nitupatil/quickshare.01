// app.js
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js/+esm';
import { supabaseUrl, supabaseKey } from './config.js';

// =========================================================
// --- SEO ROUTING FIX FOR GOOGLE SEARCH CONSOLE ---
// =========================================================
function updateSEOForRoute() {
    const currentPath = window.location.pathname.toLowerCase();
    
    // Block indexing for /Inbox or other internal app states
    if (currentPath.includes('/inbox')) {
        let metaRobots = document.querySelector('meta[name="robots"]');
        if (!metaRobots) {
            metaRobots = document.createElement('meta');
            metaRobots.name = 'robots';
            document.head.appendChild(metaRobots);
        }
        metaRobots.content = 'noindex, nofollow';
    } else {
        // Allow indexing for the public homepage
        let metaRobots = document.querySelector('meta[name="robots"]');
        if (metaRobots) {
            metaRobots.content = 'index, follow';
        }
    }
}
updateSEOForRoute(); // Run on initial load
// =========================================================


// Initialize Supabase
const supabase = createClient(supabaseUrl, supabaseKey);

// --- SILENT ANALYTICS TRACKER ---
// This function logs events to the database without blocking the UI
async function logEvent(eventType) {
    // Track interaction milestones in GA4 without filenames, PINs or OTPs.
    if (eventType !== 'page_view' && typeof window.gtag === 'function') {
        window.gtag('event', 'qs_' + eventType);
    }
    try {
        await supabase.from('analytics').insert([{ event_type: eventType }]);
    } catch (error) {
        console.error('Analytics log failed (ignored):', error);
    }
}

// Log initial page view
logEvent('page_view');

// --- DETECT QR PARAMETERS ---
const urlParams = new URLSearchParams(window.location.search);
const qrPin = urlParams.get('pin');
const qrOtp = urlParams.get('otp');
const isQRScanned = Boolean(qrPin && qrOtp);

// --- NAVIGATION & HISTORY API ---
if (!history.state) {
    history.replaceState({ view: isQRScanned ? 'view-receive' : 'view-landing' }, '', window.location.pathname);
}

window.navTo = function(viewId, pushHistory = true) {
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    const target = document.getElementById(viewId);
    if (target) target.classList.add('active');
    document.body.classList.toggle('landing-mode', viewId === 'view-landing');
    
    // Log navigation clicks for analytics
    if (viewId === 'view-send') logEvent('click_send');
    if (viewId === 'view-receive') logEvent('click_receive');
    
    // =========================================================
    // FIX: COMPLETELY CLEAR ALL FORMS WHEN GOING TO HOME PAGE
    // =========================================================
    if (viewId === 'view-landing') {
        const rxPin = document.getElementById('receiver-pin');
        const rxOtp = document.getElementById('receiver-otp');
        const rxStatus = document.getElementById('receive-status');
        if (rxPin) rxPin.value = '';
        if (rxOtp) rxOtp.value = '';
        if (rxStatus) rxStatus.innerText = '';
        
        const txPin = document.getElementById('sender-pin');
        const txMax = document.getElementById('max-downloads');
        if (txPin) txPin.value = '';
        if (txMax) txMax.value = '';
        
        vaultFilesData = [];
        const vaultGrid = document.getElementById('vault-grid');
        if (vaultGrid) vaultGrid.innerHTML = '';

        // Reset URL completely (No lingering ?pin= parameters)
        window.history.replaceState({ view: 'view-landing' }, '', window.location.pathname);
    }

    if (pushHistory) {
        let url = viewId === 'view-landing' ? window.location.pathname : window.location.pathname + '#' + viewId;
        history.pushState({ view: viewId }, '', url);
        updateSEOForRoute(); // Trigger SEO fix on client-side navigation
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
};

const originalPushState = history.pushState;
history.pushState = function() {
    originalPushState.apply(this, arguments);
    updateSEOForRoute();
};

window.addEventListener('popstate', (e) => {
    updateSEOForRoute();
    const modal = document.getElementById('preview-modal');
    if (modal && modal.classList.contains('active')) {
        window.closePreview(false);
    } else if (e.state && e.state.view) {
        window.navTo(e.state.view, false);
    } else {
        window.navTo('view-landing', false);
    }
});

// --- FILE SELECTION & DRAG DROP ---
let selectedFilesArray = [];
const fileInput = document.getElementById('file-input');
const fileListContainer = document.getElementById('file-list-container');
const uploadBtn = document.getElementById('upload-btn');

fileInput.addEventListener('change', (e) => handleNewFiles(e.target.files));

function handleNewFiles(files) {
    Array.from(files).forEach(file => {
        if (!selectedFilesArray.some(f => f.name === file.name && f.size === file.size)) {
            selectedFilesArray.push(file);
        }
    });
    renderFileList();
}

window.removeFile = function(index) {
    selectedFilesArray.splice(index, 1);
    renderFileList();
};

function renderFileList() {
    fileListContainer.innerHTML = '';
    let totalSize = 0;
    
    selectedFilesArray.forEach((file, index) => {
        totalSize += file.size;
        let icon = file.type.includes('image') ? '🖼️' : (file.type.includes('video') ? '🎥' : '📄');
        
        fileListContainer.innerHTML += `
            <div class="file-item">
                <div class="file-info">
                    <span class="file-icon">${icon}</span>
                    <div class="file-meta">
                        <div class="file-name">${file.name}</div>
                        <div class="file-size">${(file.size/1024/1024).toFixed(2)} MB</div>
                    </div>
                </div>
                <button class="remove-btn" onclick="removeFile(${index})" aria-label="Remove file">×</button>
            </div>
        `;
    });

    const addMoreBtn = document.getElementById('add-more-btn');
    if (addMoreBtn) addMoreBtn.hidden = selectedFilesArray.length === 0;
    const sendStatusEl = document.getElementById('send-status');
    if (sendStatusEl && selectedFilesArray.length > 0) sendStatusEl.textContent = '';
    if (totalSize > 50 * 1024 * 1024) {
        uploadBtn.classList.add('danger-btn');
        document.getElementById('upload-text').innerText = 'Size Exceeds 50MB';
        uploadBtn.disabled = true;
    } else {
        uploadBtn.classList.remove('danger-btn');
        document.getElementById('upload-text').innerText = 'SEND';
        uploadBtn.disabled = selectedFilesArray.length === 0;
    }
}

// --- UPLOAD FLOW ---
uploadBtn.addEventListener('click', async () => {
    const pin = document.getElementById('sender-pin').value;
    const maxDownloads = document.getElementById('max-downloads').value || 2;

    const sendStatus = document.getElementById('send-status');
    const showSendError = (msg, focusId) => {
        if (sendStatus) sendStatus.textContent = msg; else alert(msg);
        const el = focusId && document.getElementById(focusId);
        if (el) el.focus();
    };
    if (selectedFilesArray.length === 0) return showSendError('Please choose at least one file first.', 'send-drop-zone');
    if (!pin || pin.length !== 4 || !/^\d{4}$/.test(pin)) return showSendError('Please set a 4-digit PIN (numbers only).', 'sender-pin');
    if (sendStatus) sendStatus.textContent = '';

    uploadBtn.disabled = true;
    document.getElementById('upload-text').innerText = 'PACKING...';
    
    const transferAnim = document.getElementById('transfer-animation');
    if (transferAnim) transferAnim.classList.add('active');

    try {
        let filePaths = [];
        let totalSize = 0;
        document.getElementById('upload-text').innerText = 'SENDING...';

        for (let file of selectedFilesArray) {
            const fileName = `${Date.now()}_${file.name}`;
            const { error } = await supabase.storage.from('quickshares_files').upload(fileName, file);
            if (error) throw error;
            filePaths.push(fileName);
            totalSize += file.size;
        }

        const { data: shareData, error: dbError } = await supabase
            .from('shares')
            .insert([{ pin: pin, file_paths: filePaths, total_size_bytes: totalSize, max_downloads: maxDownloads }])
            .select()
            .single();

        if (dbError) throw dbError;

        // Log successful upload for analytics
        logEvent('upload_success');

        document.getElementById('upload-text').innerText = 'SENT ✦';
        
        setTimeout(() => {
            if (transferAnim) transferAnim.classList.remove('active');
            
            document.getElementById('display-pin').innerText = shareData.pin;
            document.getElementById('display-otp').innerText = shareData.otp;
            document.getElementById('download-max').innerText = shareData.max_downloads || '∞';
            
            document.getElementById('qrcode').innerHTML = '';
            const baseUrl = window.location.origin + window.location.pathname;
            const magicLink = `${baseUrl}?pin=${shareData.pin}&otp=${shareData.otp}`;
            
            new QRCode(document.getElementById('qrcode'), { 
                text: magicLink, 
                width: 150, 
                height: 150, 
                colorDark: "#1A1A2C", 
                colorLight: "#ffffff",
                correctLevel: QRCode.CorrectLevel.L
            });

            window.navTo('view-active');
            startTimer(300); 
            subscribeToRealtime(shareData.id);
        }, 500);

    } catch (err) {
        const ss = document.getElementById('send-status'); if (ss) ss.textContent = 'Upload failed: ' + err.message; else alert('Upload failed: ' + err.message);
        if (transferAnim) transferAnim.classList.remove('active');
        uploadBtn.disabled = false;
        document.getElementById('upload-text').innerText = 'SEND';
    }
});

// --- TIMER & REALTIME COUNTER ---
function startTimer(duration) {
    let timer = duration;
    const display = document.getElementById('timer');
    const interval = setInterval(() => {
        let m = parseInt(timer / 60, 10); 
        let s = parseInt(timer % 60, 10);
        m = m < 10 ? "0" + m : m; 
        s = s < 10 ? "0" + s : s;
        display.textContent = m + ":" + s;
        
        if (--timer < 0) { 
            clearInterval(interval); 
            display.textContent = "EXPIRED"; 
            display.style.color = "var(--muted)"; 
        }
    }, 1000);
}

function subscribeToRealtime(shareId) {
    supabase.channel('custom-all-channel')
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'shares', filter: `id=eq.${shareId}` }, (payload) => {
        document.getElementById('download-count').innerText = payload.new.download_count;
        if (payload.new.status === 'expired') {
            document.getElementById('timer').textContent = "EXPIRED";
            document.getElementById('timer').style.color = "var(--muted)";
        }
    }).subscribe();
}

// --- CENTRAL VERIFICATION & UNLOCK PIPELINE ---
let vaultFilesData = []; 

async function processVerification(pin, otp) {
    const statusText = document.getElementById('receive-status');
    const verifyBtn = document.getElementById('verify-btn');

    if (!pin || !otp) {
        if (statusText) statusText.innerText = 'Enter both PIN and OTP';
        return;
    }
    
    if (verifyBtn) {
        verifyBtn.innerHTML = '<span aria-hidden="true">⏳</span> unlocking...'; 
        verifyBtn.disabled = true;
    }
    if (statusText) {
        statusText.style.color = 'var(--primary)';
        statusText.innerText = '⚡ Connecting to vault...';
    }

    try {
        const { data, error } = await supabase.rpc('verify_and_download', { p_pin: pin, p_otp: otp });
        
        if (error || !data || data.length === 0) throw new Error('Invalid credentials or session expired.');

        vaultFilesData = [];
        
        for (let path of data[0].files) {
            const { data: urlData } = await supabase.storage.from('quickshares_files').createSignedUrl(path, 60);
            if (urlData) {
                const originalName = path.split('_').slice(1).join('_');
                const ext = originalName.split('.').pop().toLowerCase();
                
                let type = 'pdf';
                if (['png','jpg','jpeg','gif','webp'].includes(ext)) type = 'image';
                if (['mp4','webm','mov'].includes(ext)) type = 'video';
                
                vaultFilesData.push({ 
                    url: urlData.signedUrl, 
                    name: originalName, 
                    type: type,
                    sizeRaw: path
                });
            }
        }
        
        // Log successful download access for analytics
        logEvent('download_success');

        renderVault();
        window.navTo('view-vault');
        
        // After successfully opening vault, erase the parameters from the URL
        window.history.replaceState({ view: 'view-vault' }, '', window.location.pathname + '#view-vault');

        if (verifyBtn) {
            verifyBtn.innerHTML = '<span aria-hidden="true">🔓</span> unlock vault'; 
            verifyBtn.disabled = false;
        }
        if (statusText) statusText.innerText = '';
        
    } catch (err) {
        if (statusText) {
            statusText.style.color = 'var(--coral)';
            statusText.innerText = err.message;
        }
        if (verifyBtn) {
            verifyBtn.innerHTML = '<span aria-hidden="true">🔓</span> unlock vault'; 
            verifyBtn.disabled = false;
        }
    }
}

// Manual Receive Button Click
document.getElementById('verify-btn').addEventListener('click', () => {
    const pin = document.getElementById('receiver-pin').value;
    const otp = document.getElementById('receiver-otp').value;
    processVerification(pin, otp);
});

function renderVault() {
    const grid = document.getElementById('vault-grid');
    grid.innerHTML = '';
    
    vaultFilesData.forEach((file, index) => {
        let icon = file.type === 'image' ? '🖼️' : (file.type === 'video' ? '🎥' : '📄');
        grid.innerHTML += `
            <div class="vault-item" onclick="openPreview(${index})" role="button" tabindex="0">
                <div style="font-size:1.8rem;">${icon}</div>
                <div style="font-size:0.8rem; font-weight:700; word-break:break-word;">${file.name}</div>
                <div style="font-size:0.7rem; color:var(--muted); font-weight:500;">Ready</div>
            </div>
        `;
    });
}

// --- PREVIEW & PRINT ENGINE ---
window.openPreview = function(index) {
    history.pushState({ modal: true }, '', '#preview'); 
    
    const file = vaultFilesData[index];
    document.getElementById('preview-title').innerText = file.name;
    const modal = document.getElementById('preview-modal');
    const content = document.getElementById('preview-content');
    const actions = document.getElementById('preview-actions');
    
    modal.classList.add('active');
    
    let downloadAction = `downloadSilent('${file.url}', '${file.name}')`;
    let printAction = `printFile('${file.url}', '${file.type}')`;

    if (file.type === 'image') {
        content.innerHTML = `<img src="${file.url}" alt="${file.name}">`;
        actions.innerHTML = `
            <button onclick="${printAction}">🖨️ Print</button> 
            <button class="primary" onclick="${downloadAction}">⬇️ Download</button>
        `;
    } else if (file.type === 'video') {
        content.innerHTML = `<video controls autoplay playsinline><source src="${file.url}"></video>`;
        actions.innerHTML = `
            <button class="primary" onclick="${downloadAction}">⬇️ Download</button>
        `;
    } else {
        content.innerHTML = `<iframe src="${file.url}" style="width:100%; height:100%; border:none; background:white; border-radius:12px;"></iframe>`;
        actions.innerHTML = `
            <button onclick="${printAction}">🖨️ Print</button> 
            <button class="primary" onclick="${downloadAction}">⬇️ Download</button>
        `;
    }
};

window.closePreview = function(goBack = true) {
    if (goBack && history.state && history.state.modal) { 
        history.back();
    } else { 
        const modal = document.getElementById('preview-modal');
        if (modal) modal.classList.remove('active'); 
        document.getElementById('preview-content').innerHTML = ''; 
    }
};

// --- SILENT BLOB DOWNLOAD ---
window.downloadAllFiles = async function() {
    const btn = document.getElementById('download-all-btn');
    const originalText = document.getElementById('dl-text').innerText;
    
    document.getElementById('dl-icon').innerText = '⏳';
    document.getElementById('dl-text').innerText = 'FETCHING FILES...';
    btn.disabled = true;

    for (let file of vaultFilesData) {
        await window.downloadSilent(file.url, file.name);
        await new Promise(r => setTimeout(r, 600)); 
    }
    
    setTimeout(() => {
        document.getElementById('dl-icon').innerText = '📦';
        document.getElementById('dl-text').innerText = originalText;
        btn.disabled = false;
    }, 1500);
};

window.downloadSilent = async function(url, filename) {
    try {
        const response = await fetch(url);
        if (!response.ok) throw new Error('Network error');
        const blob = await response.blob();
        
        const localUrl = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = localUrl; 
        a.download = filename;
        
        document.body.appendChild(a); 
        a.click(); 
        
        setTimeout(() => {
            a.remove();
            window.URL.revokeObjectURL(localUrl);
        }, 100);
    } catch (e) {
        alert("Download failed. Please try again.");
    }
};

window.printFile = function(url, type) {
    const iframe = document.getElementById('print-frame');
    if (type === 'image') {
        iframe.srcdoc = `<html><head></head><body style="margin:0; text-align:center;"><img src="${url}" style="max-width:100%; max-height:100vh;" onload="window.print();"></body></html>`;
    } else {
        iframe.src = url;
        iframe.onload = () => iframe.contentWindow.print();
    }
};

// =========================================================================
// --- AUTOMATIC DIRECT EXECUTION UPON SCANNING QR ---
// =========================================================================
if (isQRScanned) {
    // Fill the inputs immediately
    const rxPin = document.getElementById('receiver-pin');
    const rxOtp = document.getElementById('receiver-otp');
    if (rxPin) rxPin.value = qrPin;
    if (rxOtp) rxOtp.value = qrOtp;
    
    // Switch to receive view instantly without keeping params in URL history
    window.navTo('view-receive', false);
    
    // Directly run the unlock pipeline
    processVerification(qrPin, qrOtp);
}
