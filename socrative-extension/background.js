chrome.runtime.onInstalled.addListener(() => {
    console.log('Socrative AI Solver installed.');
});

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === "callGemini") {
        fetchGemini(request.prompt, request.apiKey)
            .then(text => sendResponse({ text: text }))
            .catch(err => sendResponse({ error: err.toString() }));
        return true; // Keep message channel open for async response
    }
});

async function fetchGemini(prompt, apiKey) {
    // Using gemini-1.5-flash as it's the stable reference, but user can change if needed.
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent?key=${apiKey}`;

    const response = await fetch(url, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            contents: [{
                parts: [{ text: prompt }]
            }]
        })
    });

    if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`API Error: ${response.status} - ${errorText}`);
    }

    const json = await response.json();
    return json.candidates[0].content.parts[0].text.trim();
}
