// Logique de l'interface : saisie, GPS, liste, exports.
(() => {
  const $ = (id) => document.getElementById(id);
  const form = $('entry-form');
  const statusEl = $('status');
  const listEl = $('entries');
  const countEl = $('count');

  const TYPE_LABELS = {
    depart: 'Départ',
    arrivee: 'Arrivée',
    position: 'Position',
    evenement: 'Événement',
    meteo: 'Météo',
    moteur: 'Moteur / énergie',
    mouillage: 'Mouillage'
  };

  const MS_TO_KNOTS = 1.94384;

  function setStatus(msg, isError = false) {
    statusEl.textContent = msg;
    statusEl.style.color = isError ? 'var(--danger)' : 'var(--accent)';
    if (msg) setTimeout(() => { if (statusEl.textContent === msg) statusEl.textContent = ''; }, 4000);
  }

  // Lit une coordonnée saisie en décimal (43.2965, 43,2965) ou en degrés/minutes/secondes
  // (43° 17′ 47.4″ N, 43 17 47.4 N, 43° 17.79′ N). Retourne null si illisible.
  function parseCoord(text, isLat) {
    if (text === null || text === undefined) return null;
    let t = String(text).trim();
    if (t === '') return null;
    t = t.replace(/[′’`]/g, "'").replace(/[″”]/g, '"').replace(/\s+/g, ' ').replace(',', '.');
    const m = t.match(/^(-?\d{1,3}(?:\.\d+)?)\s*°?\s*(?:(\d{1,2}(?:\.\d+)?)\s*'?\s*)?(?:(\d{1,2}(?:\.\d+)?)\s*"?\s*)?([NSEOWnseow])?$/);
    if (!m) return null;
    const deg = parseFloat(m[1]);
    const min = m[2] !== undefined ? parseFloat(m[2]) : 0;
    const sec = m[3] !== undefined ? parseFloat(m[3]) : 0;
    if (min >= 60 || sec >= 60) return null;
    const hemi = m[4] ? m[4].toUpperCase() : null;
    if (hemi) {
      const ok = isLat ? 'NS' : 'EOW';
      if (!ok.includes(hemi)) return null;
    }
    let value = Math.abs(deg) + min / 60 + sec / 3600;
    const negative = deg < 0 || hemi === 'S' || hemi === 'O' || hemi === 'W';
    if (negative) value = -value;
    return Math.round(value * 1e7) / 1e7;
  }

  function numOrNull(value) {
    if (value === '' || value === null || value === undefined) return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }

  // Convertit une date/heure locale (datetime-local) en chaîne UTC ISO 8601
  function localToUtc(value) {
    if (!value) return null;
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }

  // Échelle de Beaufort : seuil inférieur de chaque force 1 à 12, en nœuds
  const BEAUFORT_LIMITS = [1, 4, 7, 11, 17, 22, 28, 34, 41, 48, 56, 64];
  function beaufortFromKnots(kn) {
    if (kn === null || kn === undefined || Number.isNaN(kn)) return null;
    let bf = 0;
    for (const limit of BEAUFORT_LIMITS) {
      if (kn >= limit) bf++;
    }
    return bf;
  }

  function strOrNull(value) {
    const s = (value || '').trim();
    return s === '' ? null : s;
  }

  // Aperçu en direct de la conversion heure locale -> UTC
  function bindUtcPreview(inputId, outId) {
    const input = $(inputId);
    const out = $(outId);
    const update = () => {
      const utc = localToUtc(input.value);
      out.textContent = utc ? `→ ${utc.replace('T', ' ').slice(0, 16)} UTC` : '';
    };
    input.addEventListener('input', update);
    input.addEventListener('change', update);
  }
  bindUtcPreview('dep-heure', 'dep-utc');
  bindUtcPreview('arr-heure', 'arr-utc');

  // Remplit latitude/longitude d'un point (départ ou arrivée) avec le GPS
  // Masque de saisie DMS : insère ° ′ ″ pendant la frappe. Un nombre décimal collé est laissé tel quel.
  function maskDms(raw, isLat) {
    const hemi = (raw.match(/[NSEOW]/i) || [])[0];
    const clean = (s) => s.replace(/[^0-9.]/g, '');
    const degLen = isLat ? 2 : 3;
    // Degrés fermés par ° ou espace (utile pour une longitude de moins de 100°)
    const sep = raw.match(/^\s*(\d{1,3})\s*[°\s]/);
    let degStr;
    let tail;
    if (sep) {
      degStr = sep[1];
      tail = clean(raw.slice(sep[0].length));
    } else {
      const c = clean(raw);
      degStr = c.slice(0, degLen);
      tail = c.slice(degStr.length);
    }
    const degComplete = Boolean(sep) || degStr.length === degLen;
    const [a, b] = tail.split('.');
    const min = a.slice(0, 2);
    const secDigits = a.slice(2, 4);
    const complete = a.length >= 4;
    const extra = a.slice(4);
    const dec = extra + (b || '');
    const hasDec = tail.includes('.') || extra.length > 0;
    let out = degComplete ? `${degStr}°` : degStr;
    if (a.length > 0) out += ` ${min}`;
    if (a.length > 2) out += `′ ${secDigits}`;
    if (complete) out += (hasDec ? '.' + dec.slice(0, 2) : '') + '″';
    if (hemi) out += ` ${hemi.toUpperCase()}`;
    return out;
  }

  // Convertit une coordonnée décimale en degrés, minutes, secondes (ex. 43° 17′ 47.4″ N)
  function formatDMS(value, isLat) {
    const hemi = isLat ? (value >= 0 ? 'N' : 'S') : (value >= 0 ? 'E' : 'O');
    const abs = Math.abs(value);
    let deg = Math.floor(abs);
    const minFloat = (abs - deg) * 60;
    let min = Math.floor(minFloat);
    let sec = Math.round((minFloat - min) * 600) / 10;
    if (sec >= 60) { sec = 0; min += 1; }
    if (min >= 60) { min = 0; deg += 1; }
    return `${deg}° ${min}′ ${sec.toFixed(1)}″ ${hemi}`;
  }

  function bindPointGps(prefix) {
    $(`${prefix}-gps`).addEventListener('click', () => {
      if (!navigator.geolocation) {
        setStatus('GPS non disponible sur cet appareil.', true);
        return;
      }
      setStatus('Recherche de la position…');
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          $(`${prefix}-lat`).value = pos.coords.latitude.toFixed(5);
          $(`${prefix}-lon`).value = pos.coords.longitude.toFixed(5);
          $(`${prefix}-lat`).dispatchEvent(new Event('input'));
          setStatus('Coordonnées ajoutées.');
        },
        (err) => setStatus(`Erreur GPS : ${err.message}`, true),
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
      );
    });
  }
  bindPointGps('dep');
  bindPointGps('arr');
  bindPointGps('pos');

  // Après une copie depuis la fenêtre Coordonnées, les boutons Copier de la traversée deviennent Coller
  let clipboardReady = false;
  function setPasteMode(on) {
    clipboardReady = on;
    ['dep', 'arr'].forEach((prefix) => {
      $(`${prefix}-copy`).textContent = on ? '📥 Coller' : '📋 Copier';
    });
  }

  // Colle "latitude, longitude" du presse-papiers dans les champs du point, puis remet Copier
  async function pasteCoords(prefix) {
    let text;
    try {
      text = await navigator.clipboard.readText();
    } catch (err) {
      setStatus('Collage impossible sur cet appareil.', true);
      return;
    }
    const parts = text.split(/[,;]/).map((s) => s.trim()).filter(Boolean);
    const lat = parts.length === 2 ? parseCoord(parts[0], true) : null;
    const lon = parts.length === 2 ? parseCoord(parts[1], false) : null;
    if (lat === null || lon === null) {
      setStatus('Coordonnées non reconnues dans le presse-papiers.', true);
      return;
    }
    $(`${prefix}-lat`).value = String(lat);
    $(`${prefix}-lon`).value = String(lon);
    $(`${prefix}-lat`).dispatchEvent(new Event('input'));
    setPasteMode(false);
    setStatus('Coordonnées collées.');
  }

  // Copie "latitude, longitude" dans le presse-papiers, pour le coller dans Navily
  function bindCopyCoords(prefix) {
    $(`${prefix}-copy`).addEventListener('click', async () => {
      if (clipboardReady && prefix !== 'pos') {
        await pasteCoords(prefix);
        return;
      }
      const lat = parseCoord($(`${prefix}-lat`).value, true);
      const lon = parseCoord($(`${prefix}-lon`).value, false);
      if (lat === null || lon === null) {
        setStatus('Renseignez des coordonnées lisibles avant de copier.', true);
        return;
      }
      const text = `${formatDMS(lat, true)}, ${formatDMS(lon, false)}`;
      try {
        await navigator.clipboard.writeText(text);
        setStatus(`Coordonnées copiées : ${text}`);
      } catch (err) {
        setStatus('Copie impossible sur cet appareil.', true);
      }
    });
  }
  bindCopyCoords('dep');
  bindCopyCoords('arr');
  bindCopyCoords('pos');

  // Fenêtre de conversion : saisie en degrés/minutes/secondes, résultat en décimal, copie
  const coordsDialog = $('coords-dialog');
  let coordsText = '';

  function updateCoordsResult() {
    const latRaw = $('cd-lat').value;
    const lonRaw = $('cd-lon').value;
    const lat = parseCoord(latRaw, true);
    const lon = parseCoord(lonRaw, false);
    const result = $('cd-result');
    const copyBtn = $('cd-copy');
    coordsText = '';
    if (!latRaw.trim() && !lonRaw.trim()) {
      result.textContent = 'Saisissez latitude et longitude.';
    } else if ((latRaw.trim() && lat === null) || (lonRaw.trim() && lon === null)) {
      result.textContent = 'Format illisible.';
    } else if (lat === null || lon === null) {
      result.textContent = 'Il manque la latitude ou la longitude.';
    } else if (lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      result.textContent = 'Coordonnées hors limites.';
    } else {
      coordsText = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
      result.textContent = `Décimal : ${coordsText}`;
    }
    copyBtn.disabled = !coordsText;
  }

  ['cd-lat', 'cd-lon'].forEach((id) => {
    const isLat = id === 'cd-lat';
    $(id).addEventListener('input', (ev) => {
      const raw = ev.target.value;
      // Nombre décimal (ex. 43.2965) : pas de masque, pour ne pas le déformer
      if (!/^\s*-?\d{1,3}\.\d+\s*$/.test(raw)) ev.target.value = maskDms(raw, isLat);
      updateCoordsResult();
    });
  });

  $('btn-coords').addEventListener('click', () => {
    $('cd-status').textContent = '';
    updateCoordsResult();
    coordsDialog.showModal();
  });

  $('cd-copy').addEventListener('click', async () => {
    if (!coordsText) return;
    try {
      await navigator.clipboard.writeText(coordsText);
      $('cd-status').textContent = 'Copié. Collez-le dans latitude et longitude.';
      setPasteMode(true);
    } catch (err) {
      $('cd-status').textContent = 'Copie impossible sur cet appareil.';
    }
  });

  $('cd-close').addEventListener('click', () => coordsDialog.close());

  // À la fermeture (bouton, touche Échap ou clic hors fenêtre), on vide la saisie
  coordsDialog.addEventListener('close', () => {
    $('cd-lat').value = '';
    $('cd-lon').value = '';
    $('cd-status').textContent = '';
    updateCoordsResult();
  });

  // Affiche sous les champs latitude/longitude les coordonnées au format DMS
  function updateDms(prefix) {
    const lat = parseCoord($(`${prefix}-lat`).value, true);
    const lon = parseCoord($(`${prefix}-lon`).value, false);
    $(`${prefix}-dms`).textContent =
      lat === null || lon === null ? '' : `${formatDMS(lat, true)}, ${formatDMS(lon, false)}`;
  }
  ['dep', 'arr', 'pos'].forEach((prefix) => {
    [`${prefix}-lat`, `${prefix}-lon`].forEach((id) => {
      $(id).addEventListener('input', () => updateDms(prefix));
      $(id).addEventListener('change', () => updateDms(prefix));
    });
  });

  // Position : affichée seulement pour les événements et la météo
  const POSITION_TYPES = ['evenement', 'meteo'];
  function positionVisible() {
    return POSITION_TYPES.includes($('type').value);
  }
  // Traversée : départ pour le type Départ, arrivée pour le type Arrivée, rien sinon
  function departureVisible() {
    return $('type').value === 'depart';
  }
  function arrivalVisible() {
    return $('type').value === 'arrivee';
  }
  function updateTypeFields() {
    $('position-block').hidden = !positionVisible();
    $('traversee-block').hidden = !(departureVisible() || arrivalVisible());
    $('departure-block').hidden = !departureVisible();
    $('arrival-block').hidden = !arrivalVisible();
  }
  $('type').addEventListener('change', updateTypeFields);
  updateTypeFields();

  // Heure de l'entrée : locale saisie, convertie en UTC pour l'enregistrement
  function setNowTime() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    $('entry-time').value =
      `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    $('entry-time').dispatchEvent(new Event('input'));
  }
  bindUtcPreview('entry-time', 'entry-utc');
  $('btn-now').addEventListener('click', setNowTime);
  setNowTime();

  // Horloge UTC en direct, utile en mer
  function tickUtcClock() {
    $('utc-clock').textContent = `UTC ${new Date().toISOString().slice(11, 19)}`;
  }
  tickUtcClock();
  setInterval(tickUtcClock, 1000);

  // Aperçu en direct de la force Beaufort calculée à partir des nœuds
  $('vent-kn').addEventListener('input', () => {
    const bf = beaufortFromKnots(numOrNull($('vent-kn').value));
    $('vent-bf').textContent = bf === null ? '' : `→ Beaufort ${bf}`;
  });

  // ----- GPS -----
  $('btn-gps').addEventListener('click', () => {
    if (!navigator.geolocation) {
      setStatus('GPS non disponible sur cet appareil.', true);
      return;
    }
    setStatus('Recherche de la position…');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const c = pos.coords;
        if (c.heading !== null && !Number.isNaN(c.heading)) $('cap').value = Math.round(c.heading);
        if (c.speed !== null && !Number.isNaN(c.speed)) {
          $('vitesse').value = (c.speed * MS_TO_KNOTS).toFixed(1);
        }
        setStatus(`Position obtenue (précision ${Math.round(c.accuracy)} m).`);
      },
      (err) => setStatus(`Erreur GPS : ${err.message}`, true),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  });

  // ----- Photos (paysage ou incident) -----
  const PHOTO_LABELS = { paysage: 'Paysage', incident: 'Incident', localisation: 'Localisation' };
  let pendingPhotos = [];

  // Réduit l'image (côté max 1280 px, JPEG) pour limiter le stockage
  function resizeImage(file, maxSide = 1024, quality = 0.7) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('image illisible'));
      };
      img.src = url;
    });
  }

  function renderPendingPhotos() {
    const box = $('photo-preview');
    box.innerHTML = '';
    pendingPhotos.forEach((p, i) => {
      const fig = document.createElement('figure');
      fig.className = 'thumb';
      const img = document.createElement('img');
      img.src = p.image;
      img.alt = `Photo ${PHOTO_LABELS[p.categorie] || ''}`;
      const cap = document.createElement('figcaption');
      cap.textContent = PHOTO_LABELS[p.categorie] || p.categorie;
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'danger small';
      del.textContent = '×';
      del.setAttribute('aria-label', 'Retirer la photo');
      del.addEventListener('click', () => {
        pendingPhotos.splice(i, 1);
        renderPendingPhotos();
      });
      fig.append(img, cap, del);
      box.appendChild(fig);
    });
  }

  $('photo-input').addEventListener('change', async (ev) => {
    const files = Array.from(ev.target.files || []);
    const categorie = $('photo-cat').value;
    for (const file of files) {
      try {
        pendingPhotos.push({ categorie, image: await resizeImage(file) });
      } catch (err) {
        setStatus(`Photo ignorée : ${err.message}`, true);
      }
    }
    ev.target.value = '';
    renderPendingPhotos();
  });

  // Vider le formulaire retire aussi les photos en attente
  form.addEventListener('reset', () => {
    pendingPhotos = [];
    renderPendingPhotos();
  });

  // ----- Enregistrement -----
  form.addEventListener('submit', async (e) => {
    e.preventDefault();

    const equipage = ($('equipage').value || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const depOn = departureVisible();
    const arrOn = arrivalVisible();
    const depUtc = depOn ? localToUtc($('dep-heure').value) : null;
    const arrUtc = arrOn ? localToUtc($('arr-heure').value) : null;
    if (depUtc && arrUtc && new Date(arrUtc) < new Date(depUtc)) {
      setStatus('L\'heure d\'arrivée est antérieure au départ.', true);
      return;
    }

    const pointsToCheck = [];
    if (depOn) pointsToCheck.push(['départ', 'dep']);
    if (arrOn) pointsToCheck.push(['arrivée', 'arr']);
    if (positionVisible()) pointsToCheck.push(['position', 'pos']);
    for (const [label, p] of pointsToCheck) {
      const rawLat = $(`${p}-lat`).value;
      const rawLon = $(`${p}-lon`).value;
      if ((rawLat.trim() && parseCoord(rawLat, true) === null) || (rawLon.trim() && parseCoord(rawLon, false) === null)) {
        setStatus(`Coordonnées illisibles pour le point de ${label}.`, true);
        return;
      }
      const lat = parseCoord(rawLat, true);
      const lon = parseCoord(rawLon, false);
      if ((lat === null) !== (lon === null)) {
        setStatus(`Renseignez latitude et longitude pour le point de ${label}.`, true);
        return;
      }
      if (lat !== null && (lat < -90 || lat > 90 || lon < -180 || lon > 180)) {
        setStatus(`Coordonnées du point de ${label} hors limites.`, true);
        return;
      }
    }

    const entry = {
      id: editingId || (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random()),
      // Horodatage UTC ISO 8601 : évite les erreurs de fuseau pendant une traversée
      timestamp: localToUtc($('entry-time').value) || new Date().toISOString(),
      type: $('type').value,
      cap: numOrNull($('cap').value),
      vitesse_kn: numOrNull($('vitesse').value),
      vent: {
        vitesse_kn: numOrNull($('vent-kn').value),
        force_bf: beaufortFromKnots(numOrNull($('vent-kn').value)),
        direction: strOrNull($('vent-dir').value)
      },
      mer: strOrNull($('mer').value),
      pression_hpa: numOrNull($('pression').value),
      moteurs: {
        babord_h: numOrNull($('moteur-bab').value),
        tribord_h: numOrNull($('moteur-tri').value)
      },
      carburant_l: numOrNull($('carburant').value),
      traversee: {
        depart: {
          lieu: depOn ? strOrNull($('dep-lieu').value) : null,
          lat: depOn ? parseCoord($('dep-lat').value, true) : null,
          lon: depOn ? parseCoord($('dep-lon').value, false) : null,
          heure_locale: depOn ? strOrNull($('dep-heure').value) : null,
          heure_utc: depUtc
        },
        arrivee: {
          lieu: arrOn ? strOrNull($('arr-lieu').value) : null,
          lat: arrOn ? parseCoord($('arr-lat').value, true) : null,
          lon: arrOn ? parseCoord($('arr-lon').value, false) : null,
          heure_locale: arrOn ? strOrNull($('arr-heure').value) : null,
          heure_utc: arrUtc
        }
      },
      equipage,
      position: positionVisible()
        ? { lat: parseCoord($('pos-lat').value, true), lon: parseCoord($('pos-lon').value, false) }
        : null,
      photos: pendingPhotos.map((p) => ({ categorie: p.categorie, image: p.image })),
      note: strOrNull($('note').value)
    };

    try {
      await JournalDB.add(entry);
      form.reset();
      $('dep-utc').textContent = '';
      $('arr-utc').textContent = '';
      $('vent-bf').textContent = '';
      const wasEditing = editingId !== null;
      clearForm();
      if (wasEditing) {
        showView('history');
        return;
      }
      setStatus('Entrée enregistrée.');
      await refresh();
    } catch (err) {
      console.error(err);
      setStatus(err.message || 'Échec de l\'enregistrement.', true);
    }
  });

  // ----- Affichage -----
  function formatDate(iso) {
    const d = new Date(iso);
    return d.toLocaleString('fr-FR', { timeZone: 'UTC', dateStyle: 'short', timeStyle: 'short' }) + ' UTC';
  }

  // Texte d'un point : nom, coordonnées et heure UTC (tous optionnels)
  function pointText(p) {
    const pieces = [];
    if (p.lieu) pieces.push(p.lieu);
    if (p.lat != null && p.lon != null) pieces.push(`(${p.lat.toFixed(4)}, ${p.lon.toFixed(4)})`);
    if (p.heure_utc) pieces.push(formatDate(p.heure_utc));
    return pieces.join(' ');
  }

  function summarize(e) {
    const parts = [];
    const tr = e.traversee || {};
    if (tr.depart && (tr.depart.lieu || tr.depart.lat != null || tr.depart.heure_utc)) {
      parts.push(`départ ${pointText(tr.depart)}`.trim());
    }
    if (tr.arrivee && (tr.arrivee.lieu || tr.arrivee.lat != null || tr.arrivee.heure_utc)) {
      parts.push(`arrivée ${pointText(tr.arrivee)}`.trim());
    }
    if (e.position && (e.position.lat != null || e.position.lon != null)) {
      parts.push(`position ${e.position.lat ?? '?'}, ${e.position.lon ?? '?'}`);
    }
    if (e.cap !== null) parts.push(`cap ${e.cap}°`);
    if (e.vitesse_kn !== null) parts.push(`${e.vitesse_kn} nds`);
    if (e.vent && (e.vent.vitesse_kn !== null || e.vent.force_bf !== null)) {
      const kn = e.vent.vitesse_kn !== null && e.vent.vitesse_kn !== undefined ? `${e.vent.vitesse_kn} nds` : '';
      const bf = e.vent.force_bf !== null && e.vent.force_bf !== undefined ? `BF${e.vent.force_bf}` : '';
      const dir = e.vent.direction ? e.vent.direction : '';
      parts.push(`vent ${[kn, bf, dir].filter(Boolean).join(' ')}`);
    }
    if (e.mer) parts.push(`mer ${e.mer}`);
    if (e.pression_hpa !== null) parts.push(`${e.pression_hpa} hPa`);
    if (e.moteurs) {
      if (e.moteurs.babord_h !== null) parts.push(`moteur bâbord ${e.moteurs.babord_h} h`);
      if (e.moteurs.tribord_h !== null) parts.push(`moteur tribord ${e.moteurs.tribord_h} h`);
    }
    if (e.carburant_l !== null) parts.push(`carburant ${e.carburant_l} L`);
    if (e.equipage && e.equipage.length) parts.push(`équipage : ${e.equipage.join(', ')}`);
    return parts.join(' · ');
  }

  function render(entries) {
    listEl.innerHTML = '';

    entries.forEach((e) => {
      const li = document.createElement('li');

      const badge = document.createElement('span');
      badge.className = 'entry-type';
      badge.textContent = TYPE_LABELS[e.type] || e.type;

      const meta = document.createElement('div');
      meta.className = 'entry-meta';
      meta.textContent = formatDate(e.timestamp);

      const summary = document.createElement('div');
      summary.textContent = summarize(e);

      li.append(badge, meta, summary);

      if (e.photos && e.photos.length) {
        const strip = document.createElement('div');
        strip.className = 'thumbs';
        e.photos.forEach((p) => {
          const fig = document.createElement('figure');
          fig.className = 'thumb';
          const img = document.createElement('img');
          img.src = p.image;
          img.alt = `Photo ${PHOTO_LABELS[p.categorie] || ''}`;
          img.loading = 'lazy';
          const cap = document.createElement('figcaption');
          cap.textContent = PHOTO_LABELS[p.categorie] || p.categorie;
          fig.append(img, cap);
          strip.appendChild(fig);
        });
        li.appendChild(strip);
      }

      if (e.note) {
        const note = document.createElement('div');
        note.className = 'entry-note';
        note.textContent = e.note;
        li.appendChild(note);
      }

      const actions = document.createElement('div');
      actions.className = 'entry-actions';
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'danger captain-only';
      del.textContent = 'Supprimer';
      del.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        if (!confirm('Supprimer cette entrée ?')) return;
        await JournalDB.delete(e.id);
        await refresh();
      });
      actions.appendChild(del);
      li.appendChild(actions);

      li.addEventListener('click', () => showDetail(e));
      listEl.appendChild(li);
    });
  }

  // Toutes les entrées chargées, et les filtres de l'historique
  let allEntries = [];

  // Texte dans lequel la recherche est faite : lieux, note, équipage, vent, date, photos…
  function searchableText(e) {
    const tr = e.traversee || {};
    const parts = [
      TYPE_LABELS[e.type] || e.type,
      summarize(e),
      e.note,
      (e.equipage || []).join(' '),
      e.mer,
      (e.vent || {}).direction,
      (tr.depart || {}).lieu,
      (tr.arrivee || {}).lieu,
      formatDate(e.timestamp),
      ...(e.photos || []).map((p) => PHOTO_LABELS[p.categorie] || p.categorie)
    ];
    return parts.filter(Boolean).join(' ').toLowerCase();
  }

  function filteredEntries() {
    const type = $('filter-type').value;
    const from = $('filter-from').value;
    const to = $('filter-to').value;
    const query = $('filter-search').value.trim().toLowerCase();
    // Les dates des entrées sont en UTC : on compare la partie AAAA-MM-JJ
    return allEntries.filter((e) => {
      const day = e.timestamp.slice(0, 10);
      return (!type || e.type === type) &&
        (!from || day >= from) &&
        (!to || day <= to) &&
        (!query || searchableText(e).includes(query));
    });
  }

  function applyFilters() {
    const list = filteredEntries();
    const filtered = list.length !== allEntries.length;
    countEl.textContent = filtered
      ? `${list.length} sur ${allEntries.length} entrée(s)`
      : `${allEntries.length} entrée(s)`;
    render(list);
  }

  async function refresh() {
    allEntries = await JournalDB.getAll();
    $('home-count').textContent = `${allEntries.length} entrée(s) enregistrée(s)`;
    applyFilters();
    updateBackupBanner();
  }

  // Filtrage immédiat : à chaque saisie ou changement de critère
  ['filter-search', 'filter-type', 'filter-from', 'filter-to'].forEach((id) => {
    $(id).addEventListener('input', applyFilters);
    $(id).addEventListener('change', applyFilters);
  });
  $('filter-reset').addEventListener('click', () => {
    $('filter-search').value = '';
    $('filter-type').value = '';
    $('filter-from').value = '';
    $('filter-to').value = '';
    applyFilters();
  });

  // ----- Détail d'une entrée : toutes les données -----
  function showDetail(e) {
    const box = $('detail-content');
    box.innerHTML = '';

    const title = document.createElement('h2');
    title.textContent = `${TYPE_LABELS[e.type] || e.type} · ${formatDate(e.timestamp)}`;
    box.appendChild(title);

    const section = (name, rows) => {
      const valid = rows.filter(([, v]) => v !== null && v !== undefined && v !== '');
      if (!valid.length) return;
      const h = document.createElement('h3');
      h.textContent = name;
      const dl = document.createElement('dl');
      dl.className = 'detail';
      valid.forEach(([label, value]) => {
        const dt = document.createElement('dt');
        dt.textContent = label;
        const dd = document.createElement('dd');
        dd.textContent = value;
        dl.append(dt, dd);
      });
      box.append(h, dl);
    };

    const tr = e.traversee || {};
    const dep = tr.depart || {};
    const arr = tr.arrivee || {};
    const vent = e.vent || {};
    const m = e.moteurs || {};
    const coords = (p) => (p.lat != null && p.lon != null ? `${formatDMS(p.lat, true)}, ${formatDMS(p.lon, false)}` : null);

    section('Traversée', [
      ['Départ : lieu', dep.lieu],
      ['Départ : coordonnées', coords(dep)],
      ['Départ : heure locale saisie', dep.heure_locale],
      ['Départ : heure UTC', dep.heure_utc ? formatDate(dep.heure_utc) : null],
      ['Arrivée : lieu', arr.lieu],
      ['Arrivée : coordonnées', coords(arr)],
      ['Arrivée : heure locale saisie', arr.heure_locale],
      ['Arrivée : heure UTC', arr.heure_utc ? formatDate(arr.heure_utc) : null]
    ]);
    const pos = e.position || {};
    section('Position', [
      ['Latitude', pos.lat != null ? formatDMS(pos.lat, true) : null],
      ['Longitude', pos.lon != null ? formatDMS(pos.lon, false) : null]
    ]);
    section('Navigation', [
      ['Cap', e.cap != null ? `${e.cap}°` : null],
      ['Vitesse', e.vitesse_kn != null ? `${e.vitesse_kn} nds` : null]
    ]);
    section('Vent', [
      ['Vitesse', vent.vitesse_kn != null ? `${vent.vitesse_kn} nds` : null],
      ['Force Beaufort', vent.force_bf != null ? `BF${vent.force_bf}` : null],
      ['Direction', vent.direction || null]
    ]);
    section('Mer et météo', [
      ['État de la mer', e.mer],
      ['Pression', e.pression_hpa != null ? `${e.pression_hpa} hPa` : null]
    ]);
    section('Moteurs et énergie', [
      ['Heures moteur bâbord', m.babord_h != null ? `${m.babord_h} h` : null],
      ['Heures moteur tribord', m.tribord_h != null ? `${m.tribord_h} h` : null],
      ['Carburant', e.carburant_l != null ? `${e.carburant_l} L` : null]
    ]);
    section('Équipage', [['Personnes à bord', (e.equipage || []).join(', ') || null]]);
    section('Note', [['Texte', e.note]]);

    if (e.photos && e.photos.length) {
      const h = document.createElement('h3');
      h.textContent = 'Photos';
      const grid = document.createElement('div');
      grid.className = 'photo-grid';
      e.photos.forEach((p) => {
        const fig = document.createElement('figure');
        fig.style.margin = '0';
        const img = document.createElement('img');
        img.src = p.image;
        img.alt = `Photo ${PHOTO_LABELS[p.categorie] || ''}`;
        const cap = document.createElement('figcaption');
        cap.textContent = PHOTO_LABELS[p.categorie] || p.categorie;
        fig.append(img, cap);
        grid.appendChild(fig);
      });
      box.append(h, grid);
    }

    const actions = document.createElement('div');
    actions.className = 'entry-actions detail-actions';
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'danger captain-only';
    del.textContent = 'Supprimer cette entrée';
    del.addEventListener('click', async () => {
      if (!confirm('Supprimer cette entrée ?')) return;
      await JournalDB.delete(e.id);
      showView('history');
    });
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'secondary captain-only';
    edit.textContent = 'Modifier cette entrée';
    edit.addEventListener('click', () => startEdit(e));
    actions.append(edit, del);
    box.appendChild(actions);

    showView('detail');
  }

  // ----- Modifier une entrée existante (capitaine uniquement) -----
  let editingId = null;

  // Date/heure UTC -> valeur locale pour le champ datetime-local
  function toLocalInput(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function setValue(id, value) {
    const el = $(id);
    el.value = value === null || value === undefined ? '' : value;
    el.dispatchEvent(new Event('input'));
  }

  function fillForm(e) {
    const tr = e.traversee || {};
    const dep = tr.depart || {};
    const arr = tr.arrivee || {};
    const vent = e.vent || {};
    const m = e.moteurs || {};
    const pos = e.position || {};
    setValue('type', e.type);
    setValue('dep-lieu', dep.lieu);
    setValue('dep-lat', dep.lat);
    setValue('dep-lon', dep.lon);
    setValue('dep-heure', dep.heure_locale);
    setValue('arr-lieu', arr.lieu);
    setValue('arr-lat', arr.lat);
    setValue('arr-lon', arr.lon);
    setValue('arr-heure', arr.heure_locale);
    setValue('pos-lat', pos.lat);
    setValue('pos-lon', pos.lon);
    setValue('cap', e.cap);
    setValue('vitesse', e.vitesse_kn);
    setValue('vent-kn', vent.vitesse_kn);
    setValue('vent-dir', vent.direction);
    setValue('mer', e.mer);
    setValue('pression', e.pression_hpa);
    setValue('moteur-bab', m.babord_h);
    setValue('moteur-tri', m.tribord_h);
    setValue('carburant', e.carburant_l);
    setValue('equipage', (e.equipage || []).join(', '));
    setValue('note', e.note);
    setValue('entry-time', toLocalInput(e.timestamp));
    pendingPhotos = (e.photos || []).map((p) => ({ categorie: p.categorie, image: p.image }));
    renderPendingPhotos();
    updateTypeFields();
  }

  function startEdit(e) {
    fillForm(e);
    editingId = e.id;
    $('form-title').textContent = 'Modifier l\'entrée';
    $('cancel-edit').hidden = false;
    showView('new');
  }

  function exitEdit() {
    editingId = null;
    $('form-title').textContent = 'Nouvelle entrée';
    $('cancel-edit').hidden = true;
  }

  // Vide tous les champs du formulaire, y compris les aperçus et les photos en attente
  function clearForm() {
    form.reset();
    ['dep-utc', 'arr-utc', 'vent-bf', 'entry-utc'].forEach((id) => {
      $(id).textContent = '';
    });
    // Champs de la traversée (départ et arrivée) remis à vide
    ['dep-lieu', 'dep-heure', 'dep-lat', 'dep-lon', 'arr-lieu', 'arr-heure', 'arr-lat', 'arr-lon'].forEach((id) => {
      $(id).value = '';
    });
    ['dep', 'arr', 'pos'].forEach((prefix) => {
      $(`${prefix}-dms`).textContent = '';
    });
    pendingPhotos = [];
    renderPendingPhotos();
    updateTypeFields();
    exitEdit();
  }

  $('cancel-edit').addEventListener('click', () => {
    clearForm();
    showView('history');
  });

  $('go-new').addEventListener('click', () => {
    clearForm();
  });

  // ----- Effacer tout -----
  $('btn-clear').addEventListener('click', async () => {
    if (!confirm('Effacer TOUT le journal ? Action irréversible sans sauvegarde.')) return;
    await JournalDB.clear();
    await refresh();
  });

  // ----- Export CSV (séparateur ; et BOM pour Excel français) -----
  const CSV_COLUMNS = [
    'timestamp_utc', 'type',
    'depart_lieu', 'depart_lat', 'depart_lon', 'depart_heure_utc',
    'arrivee_lieu', 'arrivee_lat', 'arrivee_lon', 'arrivee_heure_utc',
    'position_lat', 'position_lon', 'cap', 'vitesse_kn',
    'vent_kn', 'vent_bf', 'vent_direction', 'mer', 'pression_hpa',
    'moteur_babord_h', 'moteur_tribord_h', 'carburant_l', 'equipage', 'note', 'photos_nb'
  ];

  function csvCell(value) {
    if (value === null || value === undefined) return '';
    const s = String(value).replace(/"/g, '""');
    return /[";\n\r]/.test(s) ? `"${s}"` : s;
  }

  function toCSV(entries) {
    const rows = [CSV_COLUMNS.join(';')];
    // Export chronologique (le plus ancien d'abord)
    [...entries].reverse().forEach((e) => {
      const tr = e.traversee || {};
      const dep = tr.depart || {};
      const arr = tr.arrivee || {};
      const m = e.moteurs || {};
      const pos = e.position || {};
      rows.push([
        e.timestamp, e.type,
        dep.lieu, dep.lat, dep.lon, dep.heure_utc,
        arr.lieu, arr.lat, arr.lon, arr.heure_utc,
        pos.lat, pos.lon, e.cap, e.vitesse_kn,
        e.vent ? e.vent.vitesse_kn : '', e.vent ? e.vent.force_bf : '', e.vent ? e.vent.direction : '',
        e.mer, e.pression_hpa, m.babord_h, m.tribord_h, e.carburant_l,
        (e.equipage || []).join(', '), e.note, (e.photos || []).length
      ].map(csvCell).join(';'));
    });
    return '\uFEFF' + rows.join('\r\n');
  }

  function download(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const stamp = () => new Date().toISOString().slice(0, 10);

  $('btn-export-csv').addEventListener('click', async () => {
    const entries = await JournalDB.getAll();
    if (!entries.length) return setStatus('Journal vide.', true);
    download(`journal-${stamp()}.csv`, toCSV(entries), 'text/csv;charset=utf-8');
  });

  // ----- Sauvegarde / restauration JSON -----
  const LAST_BACKUP_KEY = 'yacht-log:last-backup';
  const BACKUP_WARN_DAYS = 5; // iOS peut purger les données après 7 jours sans ouverture

  function getLastBackup() {
    try { return localStorage.getItem(LAST_BACKUP_KEY); } catch (e) { return null; }
  }

  function setLastBackup() {
    try { localStorage.setItem(LAST_BACKUP_KEY, new Date().toISOString()); } catch (e) { /* ignore */ }
  }

  async function updateBackupBanner() {
    const banner = $('backup-banner');
    const entries = await JournalDB.getAll();
    const last = getLastBackup();
    if (!entries.length) { banner.hidden = true; return; }

    const days = last ? (Date.now() - new Date(last).getTime()) / 86400000 : Infinity;
    if (days >= BACKUP_WARN_DAYS) {
      banner.textContent = last
        ? `Dernière sauvegarde il y a ${Math.floor(days)} jour(s). Pensez à exporter une sauvegarde (bouton « Sauvegarde »).`
        : 'Aucune sauvegarde effectuée. Exportez une sauvegarde (bouton « Sauvegarde ») pour protéger vos données.';
      banner.hidden = false;
    } else {
      banner.hidden = true;
    }
  }

  $('btn-export-json').addEventListener('click', async () => {
    const entries = await JournalDB.getAll();
    const payload = { app: 'yacht-log', version: 1, exported: new Date().toISOString(), entries };
    download(`journal-sauvegarde-${stamp()}.json`, JSON.stringify(payload, null, 2), 'application/json');
    setLastBackup();
    updateBackupBanner();
  });

  $('input-import').addEventListener('change', async (ev) => {
    const file = ev.target.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!data || data.app !== 'yacht-log' || !Array.isArray(data.entries)) {
        throw new Error('Format de sauvegarde invalide');
      }
      const n = await JournalDB.importMany(data.entries);
      setStatus(`${n} entrée(s) restaurée(s).`);
      await refresh();
    } catch (err) {
      setStatus(`Restauration impossible : ${err.message}`, true);
    } finally {
      ev.target.value = '';
    }
  });

  // ----- Navigation : accueil, nouvelle entrée, historique -----
  const VIEWS = {
    auth: 'view-auth', setup: 'view-setup', boat: 'view-boat',
    home: 'view-home', new: 'entry-form', history: 'view-history', detail: 'view-detail'
  };
  let currentView = null;

  // Hauteur du bandeau, pour que la page d'accueil remplisse l'écran sous lui
  function setHeaderHeight() {
    const h = document.querySelector('header');
    if (h) document.documentElement.style.setProperty('--header-h', `${h.offsetHeight}px`);
  }
  window.addEventListener('resize', setHeaderHeight);
  setHeaderHeight();

  function showView(name) {
    setHeaderHeight();
    Object.entries(VIEWS).forEach(([key, id]) => {
      $(id).hidden = key !== name;
    });
    currentView = name;
    window.scrollTo(0, 0);
    if (name === 'history') refresh();
    if (name === 'boat') fillBoatView();
  }

  document.querySelectorAll('[data-go]').forEach((btn) => {
    btn.addEventListener('click', () => showView(btn.dataset.go));
  });

  // ----- Connexion, rôles et bateau -----
  const ROLE_LABELS = { capitaine: 'Capitaine', equipier: 'Équipier', lecture: 'Lecture seule' };
  const AUTH_MESSAGES = {
    'auth/invalid-credential': 'E-mail ou mot de passe incorrect.',
    'auth/invalid-email': 'Adresse e-mail invalide.',
    'auth/email-already-in-use': 'Cette adresse a déjà un compte.',
    'auth/weak-password': 'Mot de passe trop court (6 caractères minimum).',
    'auth/network-request-failed': 'Connexion internet nécessaire.',
    'permission-denied': 'Accès refusé par les règles de sécurité.'
  };
  const errorText = (err) => AUTH_MESSAGES[err.code] || err.message || 'Une erreur est survenue.';

  function applyState(s) {
    document.body.dataset.role = s && s.status === 'ready' ? s.role : '';
    if (!s || s.status === 'signedOut') {
      showView('auth');
      return;
    }
    if (s.status === 'error') {
      $('auth-status').textContent = s.message;
      showView('auth');
      return;
    }
    if (s.status === 'noBoat') {
      showView('setup');
      return;
    }
    // Bateau prêt : on arrive à l'accueil depuis les écrans de connexion
    if (currentView === null || currentView === 'auth' || currentView === 'setup') showView('home');
    refresh();
  }

  function fillBoatView() {
    const s = window.yachtState || {};
    $('boat-title').textContent = s.boatName || 'Bateau';
    $('boat-info').textContent = `${s.email || ''} · ${ROLE_LABELS[s.role] || ''}`;
  }

  document.addEventListener('cloud:state', (ev) => applyState(ev.detail));

  $('auth-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    $('auth-status').textContent = '';
    try {
      await YachtCloud.signIn($('auth-email').value.trim(), $('auth-pass').value);
    } catch (err) {
      $('auth-status').textContent = errorText(err);
    }
  });

  $('btn-register').addEventListener('click', async () => {
    if (!$('auth-form').reportValidity()) return;
    $('auth-status').textContent = '';
    try {
      await YachtCloud.register($('auth-email').value.trim(), $('auth-pass').value);
    } catch (err) {
      $('auth-status').textContent = errorText(err);
    }
  });

  $('create-boat-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    try {
      await YachtCloud.createBoat($('boat-name').value.trim());
    } catch (err) {
      $('setup-status').textContent = errorText(err);
    }
  });

  $('join-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    try {
      await YachtCloud.joinBoat($('join-code').value.trim().toUpperCase());
    } catch (err) {
      $('setup-status').textContent = errorText(err);
    }
  });

  $('btn-invite').addEventListener('click', async () => {
    try {
      $('invite-code').textContent = await YachtCloud.createInvite($('invite-role').value);
    } catch (err) {
      $('invite-code').textContent = errorText(err);
    }
  });

  document.querySelectorAll('.logout').forEach((btn) => {
    btn.addEventListener('click', () => YachtCloud.signOut());
  });

  // Démarrage
  applyState(window.yachtState || null);
  refresh().catch((err) => {
    console.error(err);
    setStatus('Impossible d\'ouvrir la base locale.', true);
  });
})();
