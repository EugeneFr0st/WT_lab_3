/**
 * main.js - Логика для лабораторной работы №15: Курсы валют
 */

// --- КОНСТАНТЫ И ЭЛЕМЕНТЫ DOM ---
// Используем Frankfurter API, так как он не требует ключа и имеет чистый формат
const API_URL = 'https://api.frankfurter.app/latest'; 
const TTL_SECONDS = 60; // Время жизни кэша: 60 секунд
const RETRIES = 3;      // Количество повторных попыток
const BACKOFF_MS = 500; // Начальная задержка между попытками
const TIMEOUT_MS = 5000; // Таймаут на каждый запрос

const currencyListEl = document.getElementById('currency-list');
const statusMessageEl = document.getElementById('status-message');
const refreshButton = document.getElementById('refresh-button');
const baseCurrencyInfoEl = document.getElementById('base-currency-info'); // Новый элемент

// --- TTL-КЭШ (in-memory) ---
// Структура кэша: Map<string, { data: any, timestamp: number }>
const currencyCache = new Map();

/**
 * Проверяет, актуальны ли данные в кэше.
 * @param {string} key Ключ кэша (в нашем случае - URL)
 * @returns {boolean} True, если данные актуальны.
 */
function isCacheValid(key) {
    const cachedItem = currencyCache.get(key);
    if (!cachedItem) {
        return false;
    }
    const elapsedTime = Date.now() - cachedItem.timestamp;
    // Сравниваем прошедшее время с TTL в миллисекундах
    return elapsedTime < TTL_SECONDS * 1000;
}

// --- ФУНКЦИИ УПРАВЛЕНИЯ UI ---

/**
 * Очищает контейнер и устанавливает сообщение о состоянии.
 * @param {'loading'|'error'|'empty'|'hidden'} state Текущее состояние.
 * @param {string} [message] Сообщение для отображения.
 */
function setUIState(state, message = '') {
    // Сбрасываем все классы
    statusMessageEl.className = 'message';
    statusMessageEl.style.display = 'none';
    currencyListEl.innerHTML = '';
    
    // Блокируем кнопку во время загрузки
    refreshButton.disabled = (state === 'loading');
    
    // Обновляем базовый заголовок только при ошибке или загрузке
    if (state === 'loading') {
        baseCurrencyInfoEl.textContent = 'Базовая валюта: Загрузка...';
    } else if (state === 'error') {
        baseCurrencyInfoEl.textContent = 'Базовая валюта: Сбой загрузки';
    } else if (state === 'empty') {
        baseCurrencyInfoEl.textContent = 'Базовая валюта: Нет данных';
    }


    if (state === 'loading') {
        // Отображаем спиннер/скелетон
        statusMessageEl.classList.add('loading');
        statusMessageEl.textContent = 'Загрузка курсов... (Возможны ретраи)';
        statusMessageEl.style.display = 'block';
        // Добавляем 5 элементов-скелетонов
        for (let i = 0; i < 5; i++) {
            currencyListEl.innerHTML += '<li class="skeleton-item"></li>';
        }
    } else if (state === 'error') {
        statusMessageEl.classList.add('error');
        statusMessageEl.textContent = `Ошибка загрузки: ${message}`;
        statusMessageEl.style.display = 'block';
    } else if (state === 'empty') {
        statusMessageEl.classList.add('empty');
        statusMessageEl.textContent = 'Список курсов пуст. Проверьте API.';
        statusMessageEl.style.display = 'block';
    }
}

/**
 * Отображает полученные курсы валют с парами и датой.
 * @param {object} data Полный объект данных от API.
 */
function renderCurrencies(data) {
    setUIState('hidden'); // Скрываем все статусные сообщения
    
    const { base, rates, date } = data; // Деструктуризация для удобства

    // Обновляем информацию о базовой валюте и дате
    baseCurrencyInfoEl.innerHTML = `Базовая валюта: **${base}** (Курсы от ${date})`;

    const fragment = document.createDocumentFragment();
    const currencyEntries = Object.entries(rates);
    
    if (currencyEntries.length === 0) {
        setUIState('empty');
        return;
    }

    currencyEntries.forEach(([code, value]) => {
        const li = document.createElement('li');
        // Отображаем пару валют (Например: EUR/USD) и курс
        li.innerHTML = `
            <span class="currency-code">${base} / ${code}</span>
            <span class="currency-value">${value.toFixed(4)}</span>
        `;
        fragment.appendChild(li);
    });

    currencyListEl.appendChild(fragment);
    
    // Показываем индикатор успешного обновления (на короткое время)
    const cachedItem = currencyCache.get(API_URL);
    if (cachedItem) {
        const lastUpdated = new Date(cachedItem.timestamp).toLocaleTimeString();
        statusMessageEl.classList.add('loading');
        statusMessageEl.textContent = `Успешно загружено. Актуальность до ${lastUpdated} + ${TTL_SECONDS} сек.`;
        statusMessageEl.style.display = 'block';
        setTimeout(() => statusMessageEl.style.display = 'none', 3000);
    }
}

// --- ОСНОВНАЯ ЛОГИКА: fetchWithRetry И ЗАГРУЗКА ---

/**
 * Асинхронная функция для выполнения fetch с повторными попытками (ретраями),
 * экспоненциальным бэкоффом и таймаутом.
 * (Код этой функции остается тем же, что и в предыдущем ответе)
 * @param {string} url - URL для запроса.
 * @param {object} options - Настройки: retries, backoffMs, timeoutMs.
 * @returns {Promise<object>} - Ответ в формате JSON.
 */
async function fetchWithRetry(url, {retries, backoffMs, timeoutMs}) {
    let attempt = 0;
	
    while (true) {
        attempt++;
        const controller = new AbortController();
        // Устанавливаем таймер, который вызовет controller.abort() при истечении timeoutMs
        const timer = setTimeout(() => {
            console.warn(`Attempt ${attempt}: Request timed out after ${timeoutMs}ms.`);
            controller.abort();
        }, timeoutMs);
        
        try {
            console.log(`Attempt ${attempt} of ${retries + 1}: Fetching ${url}`);
            
            // Выполняем fetch, передавая сигнал AbortController
            const res = await fetch(url, { signal: controller.signal });
            
            clearTimeout(timer); // Отменяем таймаут, если запрос успешен
            
            // Проверяем статус HTTP (например, 404, 500 и т.д.)
            if (!res.ok) {
                // Вызываем ошибку, чтобы попасть в блок catch и выполнить ретрай
                throw new Error(`HTTP Error ${res.status}: ${res.statusText}`);
            }
            
            return await res.json();
            
        } catch (err) {
            clearTimeout(timer); // Отменяем таймаут
            
            // isRetryable: Ошибки Abort (таймаут), TypeError (сеть) ИЛИ SyntaxError (некорректный JSON)
            const isRetryable = (err.name === 'AbortError' || err instanceof TypeError || err instanceof SyntaxError);
            
            if (isRetryable && attempt <= retries) {
                // Вычисляем экспоненциальный бэкофф: backoffMs * 2^(attempt-1)
                const delay = backoffMs * Math.pow(2, attempt - 1);
                console.log(`Retry attempt ${attempt}. Waiting for ${delay}ms...`);
                await new Promise(r => setTimeout(r, delay));
                continue; // Начинаем следующую попытку
            }
            
            // Выбрасываем финальную ошибку.
            throw err; 
        }
    }
}


/**
 * Основная функция для загрузки курсов с кэшированием и ретраями.
 * @param {boolean} ignoreCache Если true, принудительно игнорирует кэш.
 */
async function loadCurrencies(ignoreCache = false) {
    const cacheKey = API_URL;
    let data = null; // Будем хранить полный объект данных, а не только rates

    // 1. Проверка кэша
    if (!ignoreCache && isCacheValid(cacheKey)) {
        const cachedItem = currencyCache.get(cacheKey);
        data = cachedItem.data;
        console.log(`[КЭШ]: Данные взяты из кэша. Актуальность до ${new Date(cachedItem.timestamp + TTL_SECONDS * 1000).toLocaleTimeString()}`);
        renderCurrencies(data);
        return;
    }

    setUIState('loading');

    try {
        // 2. Загрузка через fetchWithRetry
        data = await fetchWithRetry(cacheKey, {
            retries: RETRIES,
            backoffMs: BACKOFF_MS,
            timeoutMs: TIMEOUT_MS
        });
        
        // !!! Проверка на валидность данных (учитывая, что Frankfurter не использует "success")
        if (!data || !data.rates || Object.keys(data.rates).length === 0) {
            // Эта ошибка будет поймана в блоке catch
            throw new Error('API вернуло некорректные или пустые данные (отсутствует поле "rates").');
        }

        // 3. Сохранение в кэш
        currencyCache.set(cacheKey, {
            data: data,
            timestamp: Date.now()
        });

        // 4. Отображение данных
        renderCurrencies(data);

    } catch (error) {
        console.error('Final error after all retries:', error);
        // 5. Обработка ошибки
        let errorMessage = 'Сбой сети или API.';
        if (error.name === 'AbortError') {
             errorMessage = `Таймаут истек (${TIMEOUT_MS} мс) или запрос был отменен.`;
        } else if (error.message) {
            errorMessage = error.message;
        }
        setUIState('error', errorMessage);
    }
}

// --- ИНИЦИАЛИЗАЦИЯ И ОБРАБОТЧИКИ СОБЫТИЙ ---

// Навешиваем обработчик на кнопку "Обновить"
refreshButton.addEventListener('click', () => {
    // При клике принудительно игнорируем кэш
    console.log('[UI]: Кнопка "Обновить" нажата. Игнорируем кэш.');
    loadCurrencies(true); 
});

// Запускаем первую загрузку при старте
// loadCurrencies(false);