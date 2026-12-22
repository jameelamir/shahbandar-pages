const JSON_CACHE = {};
const load = n => JSON_CACHE[n] ||= fetch(`data/${n}.json`, { cache: 'no-cache' }).then(r => r.json());
const baghdadTime = at => new Date(at).toLocaleString('en-GB', { timeZone: 'Asia/Baghdad', dateStyle: 'medium', timeStyle: 'short' }) + ' (Baghdad)';
const niceDate = d => new Date(d).toLocaleDateString('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });
async function api(url) {
    const u = new URL(url, 'https://x'), p = u.pathname.replace('/api/', ''), q = u.searchParams;
    let out;
    if (p === 'rate') { delete JSON_CACHE.rates; out = (await load('rates')).current; }
    else if (p === 'historical-rates') {
        // Count the range back from the newest quote we hold, not from today.
        const days = (await load('rates')).days, end = new Date(days.at(-1).date);
        const from = new Date(end - (q.get('days') - 1) * 864e5).toISOString().slice(0, 10);
        out = { data: days.filter(d => d.date >= from) };
    }
    else if (p === 'gold') out = { success: true, data: await load('gold') };
    else if (p === 'cbi-rate') out = { data: (await load('cbi')).latest };
    else if (p === 'cbi-historical') out = { data: (await load('cbi')).auctions };
    else if (p === 'isx-index') { const s = await load('stocks'); document.getElementById('isxAsOf').textContent = 'As of ' + niceDate(s.index_as_of); out = s.index; }
    else if (p === 'stocks') {
        const s = await load('stocks');
        window.STOCK_TOTAL = Object.keys(s.all).length;
        document.getElementById('stocksAsOf').textContent = `Prices saved between ${niceDate(s.from)} and ${niceDate(s.as_of)}`;
        out = q.get('all') ? s.all : Object.fromEntries(s.default.map(t => [t, s.all[t]]));
    }
    return { ok: true, json: async () => out };
}
// Global variables for the charts
let rateChart = null;
let cbiChart = null;
let currentTimeframe = 7; // Default to 1 week

// Helper function to generate complete date range with interpolated rates if needed
function generateCompleteDateRange(existingDates, existingRates, requiredDays) {
    // Generate all required dates
    const endDate = new Date();
    const dates = [];
    const rates = [];

    // Fill the array with dates going back 'requiredDays'
    for (let i = requiredDays - 1; i >= 0; i--) {
        const date = new Date();
        date.setDate(endDate.getDate() - i);

        // Format as YYYY-MM-DD
        const formattedDate = date.toISOString().split('T')[0];
        dates.push(formattedDate);

        // Try to find this date in existing data
        const existingIndex = existingDates.indexOf(formattedDate);
        if (existingIndex !== -1) {
            // Use the real rate for this date
            rates.push(existingRates[existingIndex]);
        } else {
            // Interpolate or use nearest available rate
            const interpolatedRate = findOrInterpolateRate(formattedDate, existingDates, existingRates);
            rates.push(interpolatedRate);
        }
    }

    return { dates, rates };
}

// Helper function to find a rate for a missing date by interpolation or finding nearest
function findOrInterpolateRate(targetDate, existingDates, existingRates) {
    if (existingDates.length === 0) {
        return null; // No data to interpolate from
    }

    // Convert dates to timestamps for numeric comparison
    const targetTime = new Date(targetDate).getTime();
    const dates = existingDates.map(d => new Date(d).getTime());

    // Find the closest dates before and after the target
    let beforeIndex = -1;
    let afterIndex = -1;

    for (let i = 0; i < dates.length; i++) {
        if (dates[i] <= targetTime && (beforeIndex === -1 || dates[i] > dates[beforeIndex])) {
            beforeIndex = i;
        }
        if (dates[i] >= targetTime && (afterIndex === -1 || dates[i] < dates[afterIndex])) {
            afterIndex = i;
        }
    }

    // If we have both before and after, interpolate
    if (beforeIndex !== -1 && afterIndex !== -1 && beforeIndex !== afterIndex) {
        const beforeTime = dates[beforeIndex];
        const afterTime = dates[afterIndex];
        const beforeRate = existingRates[beforeIndex];
        const afterRate = existingRates[afterIndex];

        const ratio = (targetTime - beforeTime) / (afterTime - beforeTime);
        return beforeRate + (afterRate - beforeRate) * ratio;
    } 
    // If we only have before or after, use the nearest
    else if (beforeIndex !== -1) {
        return existingRates[beforeIndex];
    } else if (afterIndex !== -1) {
        return existingRates[afterIndex];
    }

    // Fallback - use the latest rate
    return existingRates[existingRates.length - 1];
}

// Function to fetch rate data
async function fetchRate() {
    document.getElementById('rateDisplay').innerHTML = '<span class="loading"></span>';
    document.getElementById('rateChange').innerHTML = '';

    try {
        const response = await api('/api/rate');
        const data = await response.json();

        if (data.rate) {
            document.getElementById('rateDisplay').textContent = data.rate.toLocaleString();
            document.getElementById('timestamp').textContent = 'Posted: ' + baghdadTime(data.at);

            // Display change indicator if available and non-zero
            if (data.change !== null && data.change_percent !== null) {
                // Only show if there's an actual change
                if (data.change !== 0 && data.change_percent !== 0) {
                    const isPositive = data.change > 0;
                    const changeClass = isPositive ? 'stock-change-positive' : 'stock-change-negative';
                    const changeValue = Math.abs(data.change).toLocaleString();
                    const changePercent = Math.abs(data.change_percent).toFixed(2);

                    document.getElementById('rateChange').innerHTML = 
                        `<span class="${changeClass}">${changeValue} (${changePercent}%)</span>`;
                } else {
                    // Hide the change indicator when there's no change
                    document.getElementById('rateChange').innerHTML = '';
                }
            }
        } else {
            document.getElementById('rateDisplay').textContent = 'Rate unavailable';
        }
    } catch (error) {
        console.error('Error fetching rate:', error);
        document.getElementById('rateDisplay').textContent = 'Error loading rate';
    }
}

// Cache for historical rate data
const rateDataCache = {
    7: null,
    30: null,
    90: null,
    180: null,
    365: null
};

// Function to fetch historical rate data and update the chart
async function fetchHistoricalRates(days = 7) {
    // Show loading indicator only if we don't have cached data
    if (!rateDataCache[days]) {
        document.getElementById('chartLoading').style.display = 'flex';
        document.getElementById('chartContainer').style.display = 'none';
    } else {
        // Use cached data immediately while fetching fresh data
        const cachedData = rateDataCache[days];
        updateChart(cachedData.dates, cachedData.rates, days);

        // Show a small loading indicator to show refresh is happening
        const chartContainer = document.getElementById('chartContainer');
        const loadingIndicator = document.createElement('div');
        loadingIndicator.id = 'refreshIndicator';
        loadingIndicator.innerHTML = '<small class="text-muted">Refreshing data...</small>';
        loadingIndicator.style.position = 'absolute';
        loadingIndicator.style.top = '0';
        loadingIndicator.style.right = '10px';
        chartContainer.style.position = 'relative';
        chartContainer.appendChild(loadingIndicator);
    }

    try {
        const response = await api(`/api/historical-rates?days=${days}`);
        const data = await response.json();

        if (data.data && data.data.length > 0) {
            // Extract dates and average rates
            const dates = data.data.map(item => item.date);
            const rates = data.data.map(item => item.average_rate);

            // Update the cache
            rateDataCache[days] = { dates, rates };

            // Update or create the chart
            updateChart(dates, rates, days);

            // Remove refresh indicator if it exists
            const refreshIndicator = document.getElementById('refreshIndicator');
            if (refreshIndicator) {
                refreshIndicator.remove();
            }
        } else {
            // If no new data but we have cached data, keep showing cached data
            if (rateDataCache[days]) {
                const refreshIndicator = document.getElementById('refreshIndicator');
                if (refreshIndicator) {
                    refreshIndicator.innerHTML = '<small class="text-muted">Using cached data (no changes detected)</small>';
                    setTimeout(() => {
                        refreshIndicator.remove();
                    }, 3000);
                }
            } else {
                // No cached data and no new data
                document.getElementById('chartLoading').innerHTML = 
                    '<div class="d-flex justify-content-center align-items-center h-100">' +
                    '<p>No historical data available for this timeframe</p></div>';
            }
        }
    } catch (error) {
        console.error('Error fetching historical rates:', error);
        // If we have cached data, keep showing it
        if (rateDataCache[days]) {
            const refreshIndicator = document.getElementById('refreshIndicator');
            if (refreshIndicator) {
                refreshIndicator.innerHTML = '<small class="text-muted">Network error - Using cached data</small>';
                setTimeout(() => {
                    refreshIndicator.remove();
                }, 3000);
            }
        } else {
            // No cached data
            document.getElementById('chartLoading').innerHTML = 
                '<div class="d-flex justify-content-center align-items-center h-100">' +
                '<p>Error loading historical data</p></div>';
        }
    }
}

// Function to update or create the chart
function updateChart(dates, rates, requestedDays = 7) {
    const ctx = document.getElementById('rateChart').getContext('2d');

    // Only days with real quotes are plotted; gaps are never filled in.
    // Destroy previous chart if it exists
    if (rateChart) {
        rateChart.destroy();
    }

    // Create new chart with serious styling
    rateChart = new Chart(ctx, {
        type: 'line',
        data: {
            labels: dates,
            datasets: [{
                label: 'Exchange Rate (IQD per USD)',
                data: rates,
                borderColor: 'rgb(2, 132, 199)',
                backgroundColor: 'rgba(2, 132, 199, 0.05)',
                borderWidth: 2,
                pointRadius: 3,
                pointBackgroundColor: 'rgb(2, 132, 199)',
                pointBorderColor: 'white',
                pointBorderWidth: 1,
                pointHoverRadius: 5,
                pointHoverBackgroundColor: 'rgb(2, 132, 199)',
                pointHoverBorderColor: 'white',
                pointHoverBorderWidth: 2,
                tension: 0.2,
                fill: true
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: {
                duration: 800,
                easing: 'easeOutQuad'
            },
            plugins: {
                legend: {
                    display: false
                },
                tooltip: {
                    backgroundColor: 'rgba(15, 23, 42, 0.95)',
                    titleFont: {
                        family: "'Inter', sans-serif",
                        size: 12,
                        weight: '600'
                    },
                    bodyFont: {
                        family: "'Inter', sans-serif",
                        size: 12
                    },
                    padding: 10,
                    cornerRadius: 4,
                    displayColors: false,
                    callbacks: {
                        label: function(context) {
                            return `${context.raw.toLocaleString()} IQD`;
                        }
                    }
                }
            },
            scales: {
                x: {
                    grid: {
                        display: false
                    },
                    ticks: {
                        maxRotation: 45,
                        minRotation: 45,
                        font: {
                            family: "'Inter', sans-serif",
                            size: 10
                        },
                        color: 'rgb(71, 85, 105)'
                    }
                },
                y: {
                    beginAtZero: false,
                    grid: {
                        color: 'rgba(203, 213, 225, 0.3)'
                    },
                    ticks: {
                        font: {
                            family: "'Inter', sans-serif",
                            size: 10
                        },
                        color: 'rgb(71, 85, 105)',
                        callback: function(value) {
                            return value.toLocaleString();
                        }
                    }
                }
            }
        }
    });

    // Hide loading indicator and show chart
    document.getElementById('chartLoading').style.display = 'none';
    document.getElementById('chartContainer').style.display = 'block';
}

// Function to fetch stock data
let allStocksData = {}; // Cache for all stock data
let filteredStocks = []; // Array to hold filtered stocks

async function fetchStocks(showAll = false) {
    const stocksContainer = document.getElementById('stocksContainer');
    stocksContainer.innerHTML = '<div class="col-12 text-center py-4"><div class="loading"></div></div>';

    try {
        // Determine whether to fetch all stocks or just the default set
        const endpoint = showAll ? '/api/stocks?all=true' : '/api/stocks';
        const response = await api(endpoint);
        const data = await response.json();

        allStocksData = data; // Update cache with fetched data

        // Render stocks based on search and sort criteria
        renderStocks();


    } catch (error) {
        console.error('Error fetching stocks:', error);
        stocksContainer.innerHTML = '<div class="col-12 text-center py-4">Error loading stock data</div>';
    }
}

function renderStocks(searchTerm = '', sortBy = 'ticker') {
    const stocksContainer = document.getElementById('stocksContainer');
    stocksContainer.innerHTML = ''; // Clear existing content

    // Filter stocks based on search term
    filteredStocks = Object.entries(allStocksData)
        .filter(([ticker, stock]) => {
            const searchTermLower = searchTerm.toLowerCase();
            return (
                ticker.toLowerCase().includes(searchTermLower) ||
                (stock.name && stock.name.toLowerCase().includes(searchTermLower))
            );
        })
        .map(([ticker, stock]) => ({ ...stock, ticker }));


    // Sort stocks based on selected criteria
    filteredStocks.sort((a, b) => {
        let valueA;
        let valueB;

        switch (sortBy) {
            case 'price':
                valueA = parseFloat(a.lastPrice) || 0;
                valueB = parseFloat(b.lastPrice) || 0;
                return valueB - valueA; // High to low
                break;
            case 'priceAsc':
                valueA = parseFloat(a.lastPrice) || 0;
                valueB = parseFloat(b.lastPrice) || 0;
                return valueA - valueB; // Low to high
                break;
            case 'change':
                valueA = parseFloat(a.changePercent) || 0;
                valueB = parseFloat(b.changePercent) || 0;
                return valueB - valueA; // High to low
                break;
            case 'changeAsc':
                valueA = parseFloat(a.changePercent) || 0;
                valueB = parseFloat(b.changePercent) || 0;
                return valueA - valueB; // Low to high
                break;
            case 'marketCap':
                valueA = parseFloat(a.marketCap) || 0;
                valueB = parseFloat(b.marketCap) || 0;
                return valueB - valueA; // High to low
                break;
            default:
                valueA = a.ticker.toLowerCase();
                valueB = b.ticker.toLowerCase();
                return valueA.localeCompare(valueB); // Alphabetical
        }

        if (sortBy === 'increase') return valueB - valueA; // Descending for increase
        return valueA - valueB; // Ascending for others
    });


    // Count stocks and display info
    const stockCount = filteredStocks.length;
    // Get total number of available stocks from allStocksData or original JSON
    const showAllBtn = document.getElementById('showMoreStocksBtn');
    const isShowingAll = showAllBtn && showAllBtn.style.display === 'none';
    const totalStocks = window.STOCK_TOTAL || stockCount;
    document.getElementById('stocksCount').textContent = `Showing ${stockCount} of ${totalStocks} stocks`;

    // Show "Show All" button if we haven't loaded all available stocks yet
    const showMoreBtn = document.getElementById('showMoreStocksBtn');
    // Check if we're displaying default stocks (not all)
    if (Object.keys(allStocksData).length < totalStocks) { // Assuming default view has fewer stocks than total
        showMoreBtn.style.display = 'inline-block';
    } else {
        showMoreBtn.style.display = 'none';
    }

    // Process each stock
    filteredStocks.forEach(({ ticker, ...stock }) => {
        // Create a card for each stock
        const stockCard = document.createElement('div');
        stockCard.className = 'col-md-3 col-sm-6 mb-4';

        // Determine CSS class for change display
        let changeClass = 'stock-change-neutral';
        if (stock.changePercent && stock.changePercent !== "N/A") {
            // Extract numeric part and check if positive or negative
            const changeValue = parseFloat(stock.changePercent);
            if (changeValue > 0) {
                changeClass = 'stock-change-positive';
            } else if (changeValue < 0) {
                changeClass = 'stock-change-negative';
            }
        }

        // Get company name (fallback to ticker if not available)
        const companyName = stock.name || ticker;

        stockCard.innerHTML = `
            <div class="card stock-card h-100">
                <div class="card-body">
                    <div class="stock-ticker">${ticker}</div>
                    <div class="stock-name text-secondary small mb-2">${companyName}</div>
                    <div class="stock-price">${stock.lastPrice}</div>
                    <div class="${changeClass}">${stock.changePercent}</div>
                    ${stock.marketCap && stock.marketCap !== "N/A" ? 
                      `<div class="stock-marketcap text-secondary small mt-2">Market Cap: ${stock.marketCap}</div>` : ''}
                </div>
            </div>
        `;

        stocksContainer.appendChild(stockCard);
    });

    // Show a message if no stocks were displayed
    if (stocksContainer.children.length === 0) {
        stocksContainer.innerHTML = '<div class="col-12 text-center py-4">No stock data available</div>';
    }
}

// Cache for CBI data
let cbiDataCache = null;

// Function to fetch CBI data
async function fetchCbiData() {
    // If we have cached data, show it immediately while fetching new data
    if (cbiDataCache) {
        document.getElementById('cbiSalesDisplay').textContent = cbiDataCache.totalSales;
        document.getElementById('cbiTransfers').textContent = cbiDataCache.totalTransfers;
        document.getElementById('cbiCash').textContent = cbiDataCache.totalCash;
        document.getElementById('cbiTimestamp').textContent = 'Date: ' + cbiDataCache.date + ' (refreshing...)';
    } else {
        // Show loading indicators if no cached data
        document.getElementById('cbiSalesDisplay').innerHTML = '<span class="loading"></span>';
        document.getElementById('cbiTransfers').textContent = '-';
        document.getElementById('cbiCash').textContent = '-';
    }

    try {
        const response = await api('/api/cbi-rate');
        const result = await response.json();

        if (result.data) {
            const data = result.data;
            // Format as millions with 2 decimal places
            const totalSales = (data.total_sales / 1000000).toFixed(2);
            const totalTransfers = (data.total_transfers / 1000000).toFixed(2);
            const totalCash = (data.total_cash / 1000000).toFixed(2);

            // Update the DOM
            document.getElementById('cbiSalesDisplay').textContent = totalSales;
            document.getElementById('cbiTransfers').textContent = totalTransfers;
            document.getElementById('cbiCash').textContent = totalCash;
            document.getElementById('cbiTimestamp').textContent = 'Date: ' + data.date;

            // Update the cache
            cbiDataCache = {
                totalSales,
                totalTransfers,
                totalCash,
                date: data.date
            };
        } else {
            // If no new data but we have cached data
            if (cbiDataCache) {
                document.getElementById('cbiTimestamp').textContent = 'Date: ' + cbiDataCache.date + ' (latest available)';
            } else {
                document.getElementById('cbiSalesDisplay').textContent = 'Data unavailable';
            }
        }
    } catch (error) {
        console.error('Error fetching CBI data:', error);
        // If we have cached data, keep showing it
        if (cbiDataCache) {
            document.getElementById('cbiTimestamp').textContent = 'Date: ' + cbiDataCache.date + ' (network error)';
        } else {
            document.getElementById('cbiSalesDisplay').textContent = 'Error loading data';
        }
    }
}

// Current timeframe for CBI chart
let currentCbiTimeframe = 'weekly';  // Default to weekly now
let currentCbiDays = 60;  // Show more data by default

// Function to handle CBI chart view changes
function updateCbiChartView() {
    const showSplit = document.getElementById('cbiChartSplit').checked;
    if (cbiChart) {
        cbiChart.data.datasets.forEach((dataset, index) => {
            // Toggle visibility of split data when in total mode
            if (index > 0) {
                dataset.hidden = !showSplit;
            }
        });
        cbiChart.update();
    }
}

// Function to fetch CBI data with the current timeframe
function refreshCbiChart() {
    fetchCbiHistoricalData(currentCbiTimeframe, currentCbiDays);
}

// Function to fetch CBI historical data from API
async function fetchCbiHistoricalData(timeframe = 'daily', days = 30) {
    // Show loading indicator
    document.getElementById('cbiChartLoading').style.display = 'flex';
    document.getElementById('cbiChartContainer').style.display = 'none';

    try {
        const response = await api(`/api/cbi-historical?timeframe=${timeframe}&days=${days}`);
        const result = await response.json();

        if (result.data && result.data.length > 0) {
            // Extract data for chart
            const dates = [];
            const labels = [];
            const totalSales = [];
            const transfers = [];
            const cash = [];

            // Process data in reverse to get chronological order
            for (let i = result.data.length - 1; i >= 0; i--) {
                const item = result.data[i];
                dates.push(item.date);

                // Use custom label if available (for weekly/monthly)
                if (item.label && timeframe !== 'weekly') {
                    labels.push(item.label);
                } else {
                    // Format date for display
                    const date = new Date(item.date);
                    const formattedDate = date.toLocaleDateString('en-US', { 
                        month: 'short', 
                        day: 'numeric' 
                    });
                    labels.push(formattedDate);
                }

                totalSales.push(item.total_sales / 1e6);
                transfers.push(item.total_transfers / 1e6);
                cash.push(item.total_cash / 1e6);
            }

            // Update the chart
            updateCbiChart(dates, labels, totalSales, transfers, cash, timeframe);
        } else {
            // No data available
            document.getElementById('cbiChartLoading').innerHTML = 
                '<div class="d-flex justify-content-center align-items-center h-100">' +
                '<p>Insufficient CBI auction data available for this timeframe.<br>' +
                'Try a different timeframe or check back later.</p></div>';
            document.getElementById('cbiChartLoading').style.display = 'flex';
            document.getElementById('cbiChartContainer').style.display = 'none';
        }
    } catch (error) {
        console.error('Error fetching CBI historical data:', error);
        document.getElementById('cbiChartLoading').innerHTML = 
            '<div class="d-flex justify-content-center align-items-center h-100">' +
            '<p>Error loading CBI historical data</p></div>';
    }
}

// Function to update or create the CBI chart
function updateCbiChart(dates, labels, totalSales, transfers, cash, timeframe) {
    const ctx = document.getElementById('cbiChart').getContext('2d');

    // Destroy previous chart if it exists
    if (cbiChart) {
        cbiChart.destroy();
    }

    // Determine if split view is active
    const showSplit = document.getElementById('cbiChartSplit').checked;

    // Prepare datasets and identify special data points (like YTD)
    const ytdIndices = [];
    const highlightIndices = [];

    // Find special bars to highlight
    const currentYear = new Date().getFullYear().toString();
    const lastYear = (new Date().getFullYear() - 1).toString();
    
    dates.forEach((date, index) => {
        // No longer use YTD special highlighting
        if (date.includes(currentYear) && timeframe === 'yearly') {
            highlightIndices.push(index); // Highlight current year
        } else if (date.includes(lastYear) && timeframe === 'yearly') {
            ytdIndices.push(index); // Use YTD style for last year instead
        }
    });

    // Create backgrounds with special colors for certain bars
    const totalSalesBackgrounds = totalSales.map((_, index) => {
        if (ytdIndices.includes(index)) {
            return 'rgba(20, 184, 166, 0.8)';  // Teal for YTD
        } else if (highlightIndices.includes(index)) {
            return 'rgba(59, 130, 246, 0.8)';  // Blue for current year months
        } else {
            return 'rgba(2, 132, 199, 0.7)';   // Default blue
        }
    });

    const transfersBackgrounds = transfers.map((_, index) => {
        if (ytdIndices.includes(index)) {
            return 'rgba(45, 212, 191, 0.7)';  // Lighter teal for YTD
        } else if (highlightIndices.includes(index)) {
            return 'rgba(96, 165, 250, 0.7)';  // Lighter blue for current year
        } else {
            return 'rgba(71, 85, 105, 0.7)';   // Default gray
        }
    });

    const cashBackgrounds = cash.map((_, index) => {
        if (ytdIndices.includes(index)) {
            return 'rgba(94, 234, 212, 0.7)';  // Even lighter teal for YTD
        } else if (highlightIndices.includes(index)) {
            return 'rgba(147, 197, 253, 0.7)';  // Even lighter blue for current year
        } else {
            return 'rgba(220, 38, 38, 0.7)';    // Default red
        }
    });

    cbiChart = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: labels,
            datasets: [
                {
                    label: 'Total Sales (millions USD)',
                    data: totalSales,
                    backgroundColor: totalSalesBackgrounds,
                    borderColor: 'rgba(2, 132, 199, 1)',
                    borderWidth: 1,
                    borderRadius: 2
                },
                {
                    label: 'Transfers Abroad (millions USD)',
                    data: transfers,
                    backgroundColor: transfersBackgrounds,
                    borderColor: 'rgba(71, 85, 105, 1)',
                    borderWidth: 1,
                    borderRadius: 2,
                    hidden: !showSplit
                },
                {
                    label: 'Cash Withdrawals (millions USD)',
                    data: cash,
                    backgroundColor: cashBackgrounds,
                    borderColor: 'rgba(220, 38, 38, 1)',
                    borderWidth: 1,
                    borderRadius: 2,
                    hidden: !showSplit
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: {
                duration: 800,
                easing: 'easeOutQuad'
            },
            scales: {
                x: {
                    grid: {
                        display: false
                    },
                    ticks: {
                        maxRotation: 45,
                        minRotation: 45,
                        font: {
                            family: "'Inter', sans-serif",
                            size: 10
                        },
                        color: 'rgb(71, 85, 105)'
                    }
                },
                y: {
                    beginAtZero: true,
                    grid: {
                        color: 'rgba(203, 213, 225, 0.3)'
                    },
                    title: {
                        display: true,
                        text: 'Millions USD',
                        font: {
                            family: "'Inter', sans-serif",
                            size: 11,
                            weight: '500'
                        },
                        color: 'rgb(15, 23, 42)'
                    },
                    ticks: {
                        font: {
                            family: "'Inter', sans-serif",
                            size: 10
                        },
                        color: 'rgb(71, 85, 105)'
                    }
                }
            },
            plugins: {
                legend: {
                    position: 'top',
                    align: 'end',
                    labels: {
                        boxWidth: 12,
                        font: {
                            family: "'Inter', sans-serif",
                            size: 11,
                            weight: '400'
                        },
                        padding: 15,
                        usePointStyle: true,
                        pointStyle: 'circle'
                    }
                },
                tooltip: {
                    backgroundColor: 'rgba(15, 23, 42, 0.95)',
                    titleFont: {
                        family: "'Inter', sans-serif",
                        size: 12,
                        weight: '600'
                    },
                    bodyFont: {
                        family: "'Inter', sans-serif",
                        size: 12
                    },
                    padding: 10,
                    cornerRadius: 4,
                    callbacks: {
                        label: function(context) {
                            return `${context.dataset.label.split(' (')[0]}: ${context.raw.toFixed(1)}M`;
                        }
                    }
                }
            }
        }
    });

    // Hide loading indicator and show chart
    document.getElementById('cbiChartLoading').style.display = 'none';
    document.getElementById('cbiChartContainer').style.display = 'block';
}

// Fetch data on page load
document.addEventListener('DOMContentLoaded', () => {
    fetchRate();
    fetchStocks();
    fetchHistoricalRates(currentTimeframe);
    fetchCbiData();

    // Fetch real CBI chart data
    fetchCbiHistoricalData(currentCbiTimeframe, currentCbiDays);

    // Add CBI chart type change listener
    document.getElementById('cbiChartTotal').addEventListener('change', updateCbiChartView);
    document.getElementById('cbiChartSplit').addEventListener('change', updateCbiChartView);

    // Add CBI timeframe change listeners
    document.getElementById('cbiTimeframeWeekly').addEventListener('change', function() {
        if (this.checked) {
            currentCbiTimeframe = 'weekly';
            currentCbiDays = 60;  // Last 60 days for weekly view
            refreshCbiChart();
        }
    });

    document.getElementById('cbiTimeframeMonthly').addEventListener('change', function() {
        if (this.checked) {
            currentCbiTimeframe = 'monthly';
            currentCbiDays = 180;  // Last 6 months for monthly view
            refreshCbiChart();
        }
    });
    
    document.getElementById('cbiTimeframeYearly').addEventListener('change', function() {
        if (this.checked) {
            currentCbiTimeframe = 'yearly';
            currentCbiDays = 365;  // Full year for yearly view
            refreshCbiChart();
        }
    });

    document.getElementById('cbiTimeframeYearly').addEventListener('change', function() {
        if (this.checked) {
            currentCbiTimeframe = 'yearly';
            currentCbiDays = 365;  // Last year for yearly/YTD view
            refreshCbiChart();
        }
    });

    // Set up timeframe button click handlers
    document.querySelectorAll('.timeframe-btn').forEach(button => {
        button.addEventListener('click', function() {
            // Remove active class from all timeframe buttons
            document.querySelectorAll('.timeframe-btn').forEach(btn => {
                btn.classList.remove('active');
            });

            // Add active class to clicked button
            this.classList.add('active');

            // Get days value from the button's data attribute
            const days = parseInt(this.getAttribute('data-days'));
            currentTimeframe = days;

            // Fetch historical rates for the selected timeframe
            fetchHistoricalRates(days);
        });
    });

    // Add refresh button functionality
    document.getElementById('refreshBtn').addEventListener('click', fetchRate);
    setupStockControls(); //Setup Stock controls after DOMContentLoaded

    // Add "Show All" button functionality for stocks
    document.getElementById('showMoreStocksBtn').addEventListener('click', () => {
        fetchStocks(true);
    });
});
// Function to fetch and display the ISX 60 index
function fetchISXIndex() {
    api('/api/isx-index')
        .then(response => response.json())
        .then(data => {
            // Update index value
            document.getElementById('isxIndexValue').textContent = data.lastPrice;

            // Update change information
            const changeElement = document.getElementById('isxIndexChange');
            const changeValue = data.changeValue;
            const changePercent = data.changePercent;

            let badgeClass = 'bg-secondary';
            let changeIcon = '';

            // Determine if change is positive, negative, or neutral
            if (changeValue && changeValue !== 'N/A') {
                const numericChange = parseFloat(changeValue);
                if (numericChange > 0) {
                    badgeClass = 'bg-success';
                    changeIcon = '<i class="fas fa-caret-up me-1"></i>';
                } else if (numericChange < 0) {
                    badgeClass = 'bg-danger';
                    changeIcon = '<i class="fas fa-caret-down me-1"></i>';
                } else {
                    badgeClass = 'bg-secondary';
                }
            }

            // Update with formatted change information
            changeElement.innerHTML = `<span class="badge ${badgeClass}">${changeIcon}${changeValue} (${changePercent})</span>`;
        })
        .catch(error => {
            console.error('Error fetching ISX index:', error);
            document.getElementById('isxIndexValue').textContent = 'N/A';
            document.getElementById('isxIndexChange').innerHTML = '<span class="badge bg-danger">Error loading index data</span>';
        });
}

// Call the fetchISXIndex function when the page loads
document.addEventListener('DOMContentLoaded', function() {
    fetchISXIndex();

    // Refresh button for ISX index
    document.getElementById('refreshStocksBtn').addEventListener('click', function() {
        fetchISXIndex();
    });
});

function setupStockControls() {
    const searchInput = document.getElementById('stockSearch');
    if (searchInput) {
        searchInput.addEventListener('input', function() {
            const searchTerm = this.value.trim().toLowerCase();
            const sortSelect = document.getElementById('stockSortSelect');
            const sortBy = sortSelect ? sortSelect.value : 'ticker';
            renderStocks(searchTerm, sortBy);
        });
    }

    const sortSelect = document.getElementById('stockSortSelect');
    if (sortSelect) {
        sortSelect.addEventListener('change', function() {
                        const searchInput = document.getElementById('stockSearch');
            const searchTerm = searchInput ? searchInput.value.trim().toLowerCase() : '';
            renderStocks(searchTerm, this.value);
        });
    }

    // Refresh button
    const refreshBtn = document.getElementById('refreshStocksBtn');
    if (refreshBtn) {
        refreshBtn.addEventListener('click', function() {
            // Clear all data and fetch fresh
            allStocksData = {};
            filteredStocks = [];
            // Use current state (all or default) when refreshing
            const isShowingAll = Object.keys(allStocksData).length > 20;
            fetchStocks(isShowingAll);
        });
    }

    // Show all button
    const showMoreBtn = document.getElementById('showMoreStocksBtn');
    if (showMoreBtn) {
        showMoreBtn.addEventListener('click', function() {
            this.textContent = 'Loading...';
            this.disabled = true;
            fetchStocks(true).then(() => {
                this.style.display = 'none';
                this.disabled = false;
                this.textContent = 'Show All Stocks';
            });
        });
    }
}