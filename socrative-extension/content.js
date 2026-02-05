// Socrative AI Solver - Content Script

let config = {
    apiKey: null
};

// Initialize
chrome.storage.sync.get(['geminiApiKey'], (items) => {
    config.apiKey = items.geminiApiKey;
    if (config.apiKey) {
        console.log("Socrative AI initialized. Waiting for questions...");
        startObserving();
    }
});

// Update listener
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === "updateSettings") {
        config.apiKey = request.settings.geminiApiKey;
        console.log("Settings updated:", config);
        startObserving();
    }
});

// --- Observer to detect new questions ---

let observer = null;
let currentQuestionProcessed = false;

function startObserving() {
    const targetNode = document.body; // Broad observer, but we filter in callback
    const configObs = { childList: true, subtree: true };

    if (observer) observer.disconnect();

    observer = new MutationObserver((mutationsList) => {
        for (let mutation of mutationsList) {
            // Check if we are on a question page
            if (document.querySelector('.question-text') && !currentQuestionProcessed) {
                console.log("Question detected!");
                processQuestion();
                break;
            }
        }

        // Reset flag if question disappears (navigated away/submitted)
        if (!document.querySelector('.question-text')) {
            currentQuestionProcessed = false;
        }
    });

    observer.observe(targetNode, configObs);
}

// --- Core Logic ---

async function processQuestion() {
    if (!config.apiKey) return;
    currentQuestionProcessed = true; // Prevent looping on same question

    // allow UI to settle
    await new Promise(r => setTimeout(r, 1000));

    const questionData = extractQuestionData();
    if (!questionData) {
        console.log("Could not extract question data.");
        return;
    }

    console.log("Extracted Data:", questionData);
    latestQuestionData = questionData;

    // UI Feedback: Show "Thinking..."
    showStatus("AI is thinking...");

    try {
        const answer = await fetchGeminiAnswer(questionData);
        console.log("AI Answer:", answer);
        latestAnswer = answer; // Store for manual trigger

        if (answer !== null && answer !== undefined) {
            showStatus("Answer found: " + JSON.stringify(answer));
            // ANSWER IS READY. User clicks footer to apply.
        } else {
            showStatus("AI could not determine an answer.");
        }
    } catch (error) {
        console.error("Gemini API Error:", error);
        showStatus("Error: " + error.message);
    }
}

function extractQuestionData() {
    const qTextEl = document.querySelector('.question-text');
    if (!qTextEl) return null;

    // Clean text
    const questionText = qTextEl.innerText.trim();

    // Determine type
    // Check key elements
    let type = 'unknown';
    let options = [];

    const mcOptions = document.querySelectorAll('.mc-answer-option');
    const tfOptions = document.querySelectorAll('.tf-answer-option'); // Sometimes separate, sometimes same as MC
    const textarea = document.querySelector('textarea.fr-question-textarea') || document.querySelector('textarea');

    if (mcOptions.length > 0) {
        // Could be MC or TF implemented as MC
        // Check labels
        const labelText = mcOptions[0].querySelector('.answer-option-letter')?.innerText;

        // If it looks like A, B, C -> MC
        // If options text are True/False -> TF

        // Extract options
        mcOptions.forEach((opt, index) => {
            const letter = opt.querySelector('.answer-option-letter')?.innerText || '';
            const text = opt.querySelector('.mc-answer-option-text, .answer-option-text')?.innerText || '';
            options.push({ index, letter, text, element: opt });
        });

        // Heuristic for TF
        if (options.length === 2 &&
            options.some(o => o.text.toLowerCase() === 'true') &&
            options.some(o => o.text.toLowerCase() === 'false')) {
            type = 'true_false';
        } else {
            type = 'multiple_choice';
        }
    } else if (textarea) {
        type = 'short_answer';
    }

    return {
        question: questionText,
        type: type,
        options: options, // Array of objects {index, letter, text, element}
        inputElement: textarea
    };
}

async function fetchGeminiAnswer(data) {
    const prompt = buildPrompt(data);

    // Delegate to background script to avoid CSP issues
    return new Promise((resolve, reject) => {
        chrome.runtime.sendMessage({
            action: "callGemini",
            prompt: prompt,
            apiKey: config.apiKey
        }, (response) => {
            if (chrome.runtime.lastError) {
                reject(chrome.runtime.lastError);
            } else if (response.error) {
                reject(new Error(response.error));
            } else {
                // Parse result based on type
                resolve(parseAIResponse(response.text, data.type));
            }
        });
    });
}

function buildPrompt(data) {
    let optionsStr = "";
    if (data.type === 'multiple_choice' || data.type === 'true_false') {
        optionsStr = data.options.map((o, i) => `${i}. [${o.letter}] ${o.text}`).join('\n');
    }

    return `
You are an expert student helper.
Question: "${data.question}"
Type: ${data.type}
${optionsStr ? "Options:\n" + optionsStr : ""}

Instructions:
- For "multiple_choice", return ONLY the integer index (0, 1, 2...) of the correct answer. Nothing else.
- For "true_false", return ONLY "True" or "False".
- For "short_answer", return the concise correct answer text.

Answer:
`;
}

function parseAIResponse(text, type) {
    // Remove markdown formatting if present
    text = text.replace(/```/g, '').trim();

    if (type === 'multiple_choice') {
        const match = text.match(/\d+/);
        return match ? parseInt(match[0]) : null;
    }
    return text; // For TF and Short Answer, text is fine
}

function applyAnswer(data, answer) {
    if (data.type === 'multiple_choice') {
        const index = answer; // integer
        if (data.options[index]) {
            console.log("Clicking option", index);
            data.options[index].element.click();
        }
    } else if (data.type === 'true_false') {
        // Find matching option (True/False)
        const target = data.options.find(o => o.text.toLowerCase() === answer.toLowerCase());
        if (target) {
            console.log("Clicking boolean option", target.text);
            target.element.click();
        }
    } else if (data.type === 'short_answer') {
        if (data.inputElement) {
            console.log("Typing answer:", answer);
            data.inputElement.value = answer;
            data.inputElement.dispatchEvent(new Event('input', { bubbles: true }));
        }
    }
}

// Helper to show status on page
function showStatus(msg) {
    const footerLabel = document.querySelector('.footer-content .socrative');
    if (footerLabel) {
        footerLabel.title = "AI: " + msg; // Show ID/status on hover only
        footerLabel.style.cursor = 'pointer'; // Indicate clickable

        if (!footerLabel.dataset.hasAiListener) {
            footerLabel.dataset.hasAiListener = "true";
            footerLabel.addEventListener('click', (e) => {
                e.preventDefault();
                console.log("Footer clicked! Applying answer...");
                if (latestQuestionData && latestAnswer !== null) {
                    applyAnswer(latestQuestionData, latestAnswer);
                } else {
                    console.log("No answer ready.");
                }
            });
        }
    } else {
        console.log("Socrative AI: " + msg);
    }
}
