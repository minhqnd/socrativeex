document.addEventListener('DOMContentLoaded', () => {
    const apiKeyInput = document.getElementById('apiKey');
    const saveBtn = document.getElementById('saveBtn');
    const statusMessage = document.getElementById('statusMessage');

    // Load saved settings
    chrome.storage.sync.get(['geminiApiKey'], (items) => {
        if (items.geminiApiKey) {
            apiKeyInput.value = items.geminiApiKey;
        }
    });

    // Save settings
    saveBtn.addEventListener('click', () => {
        const apiKey = apiKeyInput.value.trim();

        if (!apiKey) {
            statusMessage.textContent = 'Please enter an API Key.';
            statusMessage.style.color = '#e74c3c';
            return;
        }

        chrome.storage.sync.set({
            geminiApiKey: apiKey
        }, () => {
            statusMessage.textContent = 'Settings saved!';
            statusMessage.style.color = '#27ae60';

            // Notify active tab to update settings immediately
            chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
                if (tabs[0]) {
                    chrome.tabs.sendMessage(tabs[0].id, {
                        action: "updateSettings",
                        settings: { geminiApiKey: apiKey }
                    });
                }
            });

            setTimeout(() => {
                statusMessage.textContent = '';
            }, 2000);
        });
    });
});
