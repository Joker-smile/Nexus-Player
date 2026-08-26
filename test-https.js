const https = require('https');
https.get('https://api.ffzyapi.com/api.php/provide/vod/?ac=detail', {
  headers: {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
    'Accept': 'application/json'
  }
}, (res) => {
  console.log('Status:', res.statusCode);
  res.on('data', d => process.stdout.write(d.toString().substring(0, 100)));
}).on('error', console.error);
