// Socrative AI Solver - Content Script

let config = {
    apiKey: null
};

// Initialize
chrome.storage.sync.get(['geminiApiKey'], (items) => {
    config.apiKey = items.geminiApiKey;
    if (config.apiKey) {
        // console.log("Socrative AI initialized. Waiting for questions...");
        startObserving();
    }
});

// Update listener
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === "updateSettings") {
        config.apiKey = request.settings.geminiApiKey;
        // console.log("Settings updated:", config);
        startObserving();
    }
});

// --- Observer to detect new questions ---

let observer = null;
let currentQuestionProcessed = false;
let lastQuestionText = ''; // Track question text to detect navigation
let isProcessing = false; // Prevent loop

function startObserving() {
    const targetNode = document.body;
    const configObs = { childList: true, subtree: true };

    if (observer) observer.disconnect();

    observer = new MutationObserver((mutationsList) => {
        // Ignore mutations from our own hint element
        const isOurMutation = mutationsList.some(m =>
            m.target.id === 'ai-hint' ||
            m.target.id === 'ai-hint-style' ||
            m.target.closest?.('#ai-hint')
        );
        if (isOurMutation || isProcessing) return;

        const questionEl = document.querySelector('.question-text');

        if (questionEl) {
            // Get text excluding our hint
            const hint = questionEl.querySelector('#ai-hint');
            const currentText = questionEl.innerText.replace(hint?.textContent || '', '').trim();

            // Detect if question changed (navigation) or is new
            if (currentText && currentText !== lastQuestionText) {
                lastQuestionText = currentText;
                currentQuestionProcessed = false;
                resetHint();
            }

            if (!currentQuestionProcessed) {
                processQuestion();
            }
        } else {
            lastQuestionText = '';
            currentQuestionProcessed = false;
            resetHint();
        }
    });

    observer.observe(targetNode, configObs);
}

// --- Core Logic ---

async function processQuestion() {
    if (!config.apiKey || isProcessing) return;
    currentQuestionProcessed = true;
    isProcessing = true; // Prevent observer loop

    // allow UI to settle
    await new Promise(r => setTimeout(r, 500));

    const questionData = extractQuestionData();
    if (!questionData) {
        isProcessing = false;
        return;
    }

    latestQuestionData = questionData;
    showStatus("...");

    try {
        const answer = await fetchGeminiAnswer(questionData);
        latestAnswer = answer;

        if (answer !== null && answer !== undefined) {
            showStatus(answer);
        } else {
            showStatus("?");
        }
    } catch (error) {
        console.error("Gemini API Error:", error);
        showStatus("Error");
    }

    isProcessing = false;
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
Bạn đang làm một bài test tiếng nhật, 
- For "multiple_choice", trả về đáp án đúng của câu hỏi. Không có giải thích gì khác. câu hỏi có thể sẽ là điền từ còn thiếu hoặc kiến thức...
- For "true_false", trả về ONLY "True" or "False".
- For "short_answer", trả về câu trả lời ngắn gọn.
- Nếu short_answer là chữ hán/việt thì dịch sang romanji, 





Answer:
`;
}

function parseAIResponse(text, type) {
    // Remove markdown formatting if present
    text = text.replace(/```/g, '').trim();

    // Return the text directly for all types (we just display it, no auto-click)
    return text;
}

// Helper to show answer subtly next to question
function showStatus(msg) {
    // Inject CSS for hover effect (only once)
    if (!document.getElementById('ai-hint-style')) {
        const style = document.createElement('style');
        style.id = 'ai-hint-style';
        style.textContent = `
            #ai-hint {
                color: rgba(204, 204, 204, 0.1) !important;
            }
            #ai-hint:hover {
                color: rgba(204, 204, 204, 0.6) !important;
            }
        `;
        document.head.appendChild(style);
    }

    // Remove old hint if exists
    let hint = document.getElementById('ai-hint');

    if (!hint) {
        // Create new hint element
        hint = document.createElement('span');
        hint.id = 'ai-hint';
        hint.style.cssText = `
            font-size: 7px;
            margin-left: 8px;
            cursor: default;
            display: inline;
            vertical-align: baseline;
            line-height: 0;
        `;

        // Click to hide
        hint.addEventListener('click', (e) => {
            e.stopPropagation();
            hint.style.display = 'none';
        });

        // Insert inside the <p> tag (or <pre> if no p) within .question-text
        const questionP = document.querySelector('.question-text pre p') || document.querySelector('.question-text pre');
        if (questionP) {
            questionP.appendChild(hint);
        }
    }

    // Update text and show
    hint.textContent = ' ' + msg;
    hint.style.display = 'inline';

    // Also set title attributes
    const footerLabel = document.querySelector('.footer-content .socrative');
    if (footerLabel) footerLabel.title = msg;

    const questionText = document.querySelector('.question-text');
    if (questionText) questionText.title = msg;
}

// Reset hint visibility when new question detected
function resetHint() {
    const hint = document.getElementById('ai-hint');
    if (hint) {
        hint.remove();
    }
}
