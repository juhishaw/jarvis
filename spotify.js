// Spotify search via Client-Credentials (no user OAuth). Playback is done by
// AppleScript telling the desktop Spotify app to play the found track URI.
// Needs SPOTIFY_CLIENT_ID + SPOTIFY_CLIENT_SECRET in ~/projects/jarvis/.env.
const fs = require('fs'), https = require('https'), path = require('path');

function creds(){
  let id = process.env.SPOTIFY_CLIENT_ID, sec = process.env.SPOTIFY_CLIENT_SECRET;
  if (!id || !sec) {
    try { const t = fs.readFileSync(path.join(__dirname, '.env'), 'utf8');
      id  = id  || (t.match(/SPOTIFY_CLIENT_ID\s*=\s*["']?([^"'\s]+)/)     || [])[1];
      sec = sec || (t.match(/SPOTIFY_CLIENT_SECRET\s*=\s*["']?([^"'\s]+)/) || [])[1];
    } catch(_) {}
  }
  return (id && sec) ? { id, sec } : null;
}
const configured = () => !!creds();

let tok = null, tokExp = 0;
function getToken(){
  if (tok && Date.now() < tokExp) return Promise.resolve(tok);
  const c = creds(); if (!c) return Promise.reject(new Error('no spotify creds'));
  const body = 'grant_type=client_credentials';
  const auth = Buffer.from(`${c.id}:${c.sec}`).toString('base64');
  return new Promise((res, rej) => {
    const req = https.request({ host:'accounts.spotify.com', path:'/api/token', method:'POST',
      headers:{ 'Content-Type':'application/x-www-form-urlencoded', 'Authorization':`Basic ${auth}`, 'Content-Length':Buffer.byteLength(body) } },
      r => { let d=''; r.on('data',c=>d+=c); r.on('end',()=>{ try { const j=JSON.parse(d);
        if (j.access_token){ tok=j.access_token; tokExp=Date.now()+(j.expires_in-60)*1000; res(tok); }
        else rej(new Error(j.error_description || j.error || 'token failed')); } catch(e){ rej(e); } }); });
    req.on('error', rej); req.write(body); req.end();
  });
}

// find the best-matching track → { uri, name, artist }
function searchTrack(q){
  return getToken().then(t => new Promise((res, rej) => {
    https.get({ host:'api.spotify.com', path:`/v1/search?type=track&limit=1&q=${encodeURIComponent(q)}`,
      headers:{ 'Authorization':`Bearer ${t}` } },
      r => { let d=''; r.on('data',c=>d+=c); r.on('end',()=>{ try { const j=JSON.parse(d);
        const it = j.tracks && j.tracks.items && j.tracks.items[0];
        res(it ? { uri: it.uri, name: it.name, artist: (it.artists[0]||{}).name || '' } : null);
      } catch(e){ rej(e); } }); }).on('error', rej);
  }));
}

module.exports = { configured, searchTrack };
