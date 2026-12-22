
document.addEventListener('DOMContentLoaded', function() {
  // Fetch gold price data
  fetchGoldPrice();
  
  // Set up refresh interval (every 15 minutes)
  setInterval(fetchGoldPrice, 15 * 60 * 1000);
});

function fetchGoldPrice() {
  api('/api/gold')
    .then(response => response.json())
    .then(data => {
      if (data.success && data.data) {
        updateGoldPriceDisplay(data.data);
      } else {
        console.error('Failed to fetch gold price data:', data.error);
      }
    })
    .catch(error => {
      console.error('Error fetching gold price:', error);
    });
}

function updateGoldPriceDisplay(goldData) {
  const goldPricePerGramElement = document.getElementById('goldPricePerGram');
  const goldPricePerMithqalElement = document.getElementById('goldPricePerMithqal');
  const goldPriceTimestampElement = document.getElementById('goldPriceTimestamp');
  
  if (goldPricePerGramElement && goldPricePerMithqalElement && goldPriceTimestampElement) {
    // Format price with thousands separator
    goldPricePerGramElement.textContent = formatNumber(goldData.price_per_gram) + ' IQD';
    goldPricePerMithqalElement.textContent = formatNumber(goldData.price_per_mithqal) + ' IQD';
    
    // Format timestamp
    const timestamp = goldData.timestamp ? new Date(goldData.timestamp * 1000) : new Date();
    goldPriceTimestampElement.textContent = formatDateTime(timestamp);
  }
}

function formatNumber(num) {
  return num.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function formatDateTime(date) {
  return baghdadTime(date);
}
