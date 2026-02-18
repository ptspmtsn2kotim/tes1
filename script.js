// Sistem Absensi Harian Siswa - MTsN 2 Kotim
// Tech: HTML + TailwindCSS + Vanilla JS + Chart.js + jsQR + SheetJS
// Storage: LocalStorage

(function () {
  const VERSION = '1.0.0';
  const STORAGE_KEY = 'absensi_app_data_v1';

  // State
  let state = {
    settings: {
      title: 'Absensi Harian Siswa',
      school: 'MTsN 2 Kotim',
      academicYear: '2026/2027',
      logo: '',
      gasUrl: ''
    },
    students: [], // {id, name, class, photo, skills, notes}
    attendance: [] // {timestamp, studentId, name, class, status, via}
  };

  // Utils
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const todayStr = (d = new Date()) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };
  const formatTime = (ts) => new Date(ts).toLocaleString('id-ID');
  const uid = () => Math.random().toString(36).slice(2);
  const debounce = (fn, wait = 250) => {
    let t;
    return (...args) => {
      clearTimeout(t);
      t = setTimeout(() => fn.apply(null, args), wait);
    };
  };
  const saveData = () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    renderHeader();
  };
  const loadData = () => {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        state = Object.assign(state, parsed);
      } catch (e) {
        console.warn('Failed to parse saved data, using defaults', e);
      }
    } else {
      // Seed example data
      state.students = [
        { id: '2024001', name: 'Ahmad Fauzi', class: '8A', photo: '', skills: { dribbling: 65, passing: 60, shooting: 70, defense: 55, speed: 68, stamina: 60 }, notes: '' },
        { id: '2024002', name: 'Siti Nurhaliza', class: '8A', photo: '', skills: { dribbling: 50, passing: 75, shooting: 55, defense: 60, speed: 62, stamina: 70 }, notes: '' },
        { id: '2024003', name: 'Rizky Pratama', class: '9B', photo: '', skills: { dribbling: 80, passing: 70, shooting: 85, defense: 60, speed: 75, stamina: 65 }, notes: '' }
      ];
      saveData();
    }
  };

  // Toast
  let toastTimer;
  const showToast = (msg, ms = 2000) => {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), ms);
  };

  // Header render
  const renderHeader = () => {
    $('#appTitle').textContent = state.settings.title || 'Absensi Harian Siswa';
    $('#appSubtitle').textContent = `${state.settings.school || ''} • ${state.settings.academicYear || ''}`;
    if (state.settings.logo) {
      $('#appLogo').src = state.settings.logo;
    }
  };

  // Tabs
  const switchTab = (id) => {
    $$('.tab-panel').forEach(p => p.classList.add('hidden'));
    $(`#${id}`).classList.remove('hidden');
    $$('.tab-btn').forEach(b => {
      if (b.dataset.tab === id) {
        b.classList.add('text-primary', 'font-medium');
        b.classList.remove('text-slate-600');
      } else {
        b.classList.remove('text-primary', 'font-medium');
        b.classList.add('text-slate-600');
      }
    });
    // On tab change hooks
    if (id === 'tab-reports') renderReport();
    if (id === 'tab-students') renderStudents();
    if (id === 'tab-profiles') populateProfileList();
    if (id === 'tab-scan') stopScanner(); // ensure off when switching away
  };

  // Camera Scanner
  let videoStream = null;
  let scanning = false;
  let currentDeviceIdx = 0;
  let devices = [];
  let scanRaf = null;
  let lastScanned = new Map(); // key: studentId => timestamp
  const SCAN_COOLDOWN = 3000;

  const parseQRContent = (text) => {
    // Accept: STUDENT:<ID>, NAMA:<Nama>, QR-SMP3-<ID>
    if (!text) return null;
    text = String(text).trim();
    if (text.startsWith('STUDENT:')) {
      const id = text.replace(/^STUDENT:/i, '').trim();
      return { id };
    }
    if (text.startsWith('NAMA:')) {
      const name = text.replace(/^NAMA:/i, '').trim().toLowerCase();
      const student = state.students.find(s => s.name.toLowerCase() === name);
      if (student) return { id: student.id };
    }
    const match = text.match(/QR-SMP3-(\d+)/i);
    if (match) return { id: match[1] };
    // fallback: try to find by id directly
    const s = state.students.find(x => x.id === text);
    if (s) return { id: s.id };
    return null;
  };

  const startScanner = async () => {
    try {
      devices = await navigator.mediaDevices.enumerateDevices();
      const cams = devices.filter(d => d.kind === 'videoinput');
      if (cams.length === 0) {
        showToast('Kamera tidak ditemukan');
        return;
      }
      if (!videoStream) {
        await openCamera(cams[currentDeviceIdx]?.deviceId || undefined);
      }
      $('#btnStartScan').disabled = true;
      $('#btnStopScan').disabled = false;
      $('#btnSwitchCam').disabled = cams.length < 2;
      $('#scannerOverlay').classList.remove('hidden');
      scanning = true;
      $('#scanStatus').textContent = 'Memindai QR...';
      tickScan();
    } catch (e) {
      console.error(e);
      showToast('Gagal mengakses kamera');
    }
  };

  const openCamera = async (deviceId) => {
    stopScanner();
    const constraints = {
      video: deviceId ? { deviceId: { exact: deviceId } } : { facingMode: 'environment' },
      audio: false
    };
    videoStream = await navigator.mediaDevices.getUserMedia(constraints);
    const video = $('#qrVideo');
    video.srcObject = videoStream;
    await video.play();
  };

  const stopScanner = () => {
    scanning = false;
    if (scanRaf) cancelAnimationFrame(scanRaf);
    const video = $('#qrVideo');
    if (video) {
      video.pause();
      video.srcObject = null;
    }
    if (videoStream) {
      videoStream.getTracks().forEach(t => t.stop());
      videoStream = null;
    }
    $('#btnStartScan').disabled = false;
    $('#btnStopScan').disabled = true;
    $('#scannerOverlay').classList.add('hidden');
    $('#scanStatus').textContent = 'Kamera berhenti.';
  };

  const tickScan = () => {
    if (!scanning) return;
    const video = $('#qrVideo');
    const canvas = $('#qrCanvas');
    const ctx = canvas.getContext('2d');
    if (video.readyState === video.HAVE_ENOUGH_DATA) {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(img.data, img.width, img.height);
      if (code && code.data) {
        const parsed = parseQRContent(code.data);
        if (parsed && parsed.id) {
          onQRDetected(parsed.id);
        }
      }
    }
    scanRaf = requestAnimationFrame(tickScan);
  };

  const onQRDetected = (studentId) => {
    const now = Date.now();
    const last = lastScanned.get(studentId) || 0;
    if (now - last < SCAN_COOLDOWN) return;
    lastScanned.set(studentId, now);

    const student = state.students.find(s => s.id === studentId);
    if (!student) {
      addScanLog(`ID tidak dikenal: ${studentId}`, 'Unknown', '', 'Unknown');
      showToast('ID tidak dikenal');
      return;
    }
    addAttendance(studentId, 'Hadir', 'QR');
    addScanLog(`Hadir: ${student.name}`, student.name, student.class, 'QR');
    showToast(`${student.name} - Hadir`);
  };

  const addScanLog = (text, name, cls, via) => {
    const row = document.createElement('div');
    row.className = 'text-sm bg-slate-100 rounded px-2 py-1';
    row.innerHTML = `<span class="font-mono">${new Date().toLocaleTimeString('id-ID')}</span> — ${text}`;
    $('#scanLog').prepend(row);
    while ($('#scanLog').children.length > 50) $('#scanLog').lastChild.remove();
  };

  // Attendance management
  const addAttendance = (studentId, status = 'Hadir', via = 'Manual') => {
    const student = state.students.find(s => s.id === studentId);
    if (!student) return null;
    const entry = {
      timestamp: new Date().toISOString(),
      studentId: student.id,
      name: student.name,
      class: student.class,
      status,
      via
    };
    // If status is Hadir and same day already marked Hadir by scan/manual, avoid duplicates? Keep multiple for history, but for live and daily stat we only count once per day per student per status
    state.attendance.push(entry);
    saveData();
    if (!$('#tab-reports').classList.contains('hidden')) renderReport();
    if (!$('#tab-manual').classList.contains('hidden')) renderManualTable();
    if (!$('#tab-profiles').classList.contains('hidden') && $('#profileDetail') && !$('#profileDetail').classList.contains('hidden')) {
      renderProfileHistory($('#profileStudent').value);
    }
    return entry;
  };

  // Manual tab
  const renderManualTable = () => {
    const day = $('#manualTime').value ? new Date($('#manualTime').value) : new Date();
    const dayStart = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
    const dayEnd = dayStart + 24 * 60 * 60 * 1000 - 1;
    const rows = state.attendance
      .filter(a => new Date(a.timestamp).getTime() >= dayStart && new Date(a.timestamp).getTime() <= dayEnd)
      .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
    const body = $('#manualTableBody');
    body.innerHTML = '';
    rows.forEach(a => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td class="py-2">${new Date(a.timestamp).toLocaleString('id-ID')}</td>
        <td class="py-2">${a.name}</td>
        <td class="py-2">${a.class}</td>
        <td class="py-2"><span class="px-2 py-0.5 rounded text-xs ${badgeClass(a.status)}">${a.status}</span></td>
        <td class="py-2">${a.via}</td>
      `;
      body.appendChild(tr);
    });
  };

  const badgeClass = (status) => {
    switch (status) {
      case 'Hadir': return 'bg-emerald-100 text-emerald-700';
      case 'Sakit': return 'bg-amber-100 text-amber-700';
      case 'Izin': return 'bg-sky-100 text-sky-700';
      case 'Alfa': return 'bg-rose-100 text-rose-700';
      default: return 'bg-slate-100 text-slate-700';
    }
  };

  // Students tab
  const populateClassFilters = () => {
    const classes = Array.from(new Set(state.students.map(s => s.class))).sort();
    const filterKelas = $('#filterKelas');
    const recapFilter = $('#recapFilterKelas');
    filterKelas.innerHTML = '<option value="">Semua Kelas</option>';
    recapFilter.innerHTML = '<option value="">Semua Kelas</option>';
    classes.forEach(c => {
      const o1 = document.createElement('option');
      o1.value = c; o1.textContent = c;
      filterKelas.appendChild(o1);
      const o2 = document.createElement('option');
      o2.value = c; o2.textContent = c;
      recapFilter.appendChild(o2);
    });
  };

  const renderStudents = () => {
    populateClassFilters();
    const q = ($('#searchStudent').value || '').toLowerCase();
    const fk = $('#filterKelas').value;
    const rows = state.students
      .filter(s => (!fk || s.class === fk))
      .filter(s => !q || s.name.toLowerCase().includes(q) || s.id.toLowerCase().includes(q))
      .sort((a, b) => a.class.localeCompare(b.class) || a.name.localeCompare(b.name));
    const body = $('#studentsTableBody');
    body.innerHTML = '';
    rows.forEach(s => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td class="py-2"><img src="${s.photo || 'https://via.placeholder.com/40?text=F'}" class="w-10 h-10 rounded object-cover border border-slate-200"></td>
        <td class="py-2 font-mono">${s.id}</td>
        <td class="py-2">${s.name}</td>
        <td class="py-2">${s.class}</td>
        <td class="py-2">
          <button class="px-2 py-1 text-xs rounded-md border border-slate-200 hover:bg-slate-100" data-edit="${s.id}">Edit</button>
          <button class="px-2 py-1 text-xs rounded-md border border-slate-200 hover:bg-slate-100" data-del="${s.id}">Hapus</button>
          <button class="px-2 py-1 text-xs rounded-md border border-slate-200 hover:bg-slate-100" data-qr="${s.id}">QR</button>
        </td>
      `;
      body.appendChild(tr);
    });
    // Bind actions
    $$('#studentsTableBody [data-edit]').forEach(btn => btn.addEventListener('click', (e) => openStudentModal(e.target.dataset.edit)));
    $$('#studentsTableBody [data-del]').forEach(btn => btn.addEventListener('click', (e) => deleteStudent(e.target.dataset.del)));
    $$('#studentsTableBody [data-qr]').forEach(btn => btn.addEventListener('click', (e) => showStudentQR(e.target.dataset.qr)));
  };

  const openStudentModal = (id) => {
    const isEdit = !!id;
    $('#studentModalTitle').textContent = isEdit ? 'Edit Siswa' : 'Tambah Siswa';
    $('#deleteStudentBtn').classList.toggle('hidden', !isEdit);
    $('#studentIdOrig').value = id || '';
    const s = isEdit ? state.students.find(x => x.id === id) : { id: '', name: '', class: '', photo: '', skills: defaultSkills(), notes: '' };
    $('#studentId').value = s.id || '';
    $('#studentName').value = s.name || '';
    $('#studentClass').value = s.class || '';
    $('#studentNotes').value = s.notes || '';
    $('#studentPhoto').value = '';
    // preview existing photo by setting src attribute through dataset
    if (isEdit) {
      // Use temp img preview in modal
      if (!$('#studentPhotoPreview')) {
        const img = document.createElement('img');
        img.id = 'studentPhotoPreview';
        img.className = 'w-20 h-20 rounded object-cover border border-slate-200 mt-2';
        $('#studentForm').appendChild(img);
      }
      $('#studentPhotoPreview').src = s.photo || 'https://via.placeholder.com/80?text=F';
    } else {
      const prev = $('#studentPhotoPreview');
      if (prev) prev.remove();
    }
    $('#studentModal').classList.remove('hidden');
  };

  const closeStudentModal = () => {
    $('#studentModal').classList.add('hidden');
  };

  const defaultSkills = () => ({ dribbling: 50, passing: 50, shooting: 50, defense: 50, speed: 50, stamina: 50 });

  const readFileAsDataURL = (file) => new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = reject;
    fr.readAsDataURL(file);
  });

  const deleteStudent = (id) => {
    const s = state.students.find(x => x.id === id);
    if (!s) return;
    if (!confirm(`Hapus siswa ${s.name}?`)) return;
    state.students = state.students.filter(x => x.id !== id);
    // Keep attendance logs but they still reference id -> name/class snapshot preserved
    saveData();
    renderStudents();
    showToast('Siswa dihapus');
  };

  const showStudentQR = (id) => {
    const s = state.students.find(x => x.id === id);
    if (!s) return;
    const data = `STUDENT:${s.id}`;
    const w = window.open('', '_blank', 'width=360,height=420');
    w.document.write(`
      <html><head><title>QR ${s.name}</title></head>
      <body style="font-family: system-ui; padding: 16px;">
        <h3 style="margin: 0 0 8px;">${s.name} (${s.class})</h3>
        <canvas id="qrc"></canvas>
        <p style="font-size: 12px; color: #64748b; margin-top: 10px;">Scan: ${data}</p>
        <script src="https://cdn.jsdelivr.net/npm/qrcode@1.5.3/build/qrcode.min.js"></script>
        <script>
          const canvas = document.getElementById('qrc');
          QRCode.toCanvas(canvas, ${JSON.stringify(data)}, { width: 300 }, function (error) {
            if (error) console.error(error);
          });
        </script>
      </body></html>
    `);
  };

  // Students import/export
  const exportStudentsXLSX = () => {
    const data = state.students.map(s => ({
      ID: s.id, Nama: s.name, Kelas: s.class,
      Dribbling: s.skills?.dribbling ?? 50,
      Passing: s.skills?.passing ?? 50,
      Shooting: s.skills?.shooting ?? 50,
      Defense: s.skills?.defense ?? 50,
      Speed: s.skills?.speed ?? 50,
      Stamina: s.skills?.stamina ?? 50,
      Catatan: s.notes || ''
    }));
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Siswa');
    XLSX.writeFile(wb, `data_siswa_${todayStr()}.xlsx`);
  };

  const importStudentsXLSX = async (file) => {
    const data = await file.arrayBuffer();
    const wb = XLSX.read(data, { type: 'array' });
    const ws = wb.Sheets[wb.SheetNames[0]];
    const json = XLSX.utils.sheet_to_json(ws, { defval: '' });
    // Expect columns: ID, Nama, Kelas, Dribbling, Passing, Shooting, Defense, Speed, Stamina, Catatan
    let added = 0, updated = 0;
    json.forEach(row => {
      const id = String(row['ID'] ?? '').trim();
      const name = String(row['Nama'] ?? '').trim();
      const cls = String(row['Kelas'] ?? '').trim();
      if (!id || !name || !cls) return;
      const idx = state.students.findIndex(s => s.id === id);
      const entry = {
        id, name, class: cls,
        photo: '',
        skills: {
          dribbling: Number(row['Dribbling'] ?? 50),
          passing: Number(row['Passing'] ?? 50),
          shooting: Number(row['Shooting'] ?? 50),
          defense: Number(row['Defense'] ?? 50),
          speed: Number(row['Speed'] ?? 50),
          stamina: Number(row['Stamina'] ?? 50)
        },
        notes: String(row['Catatan'] ?? '')
      };
      if (idx >= 0) {
        state.students[idx] = Object.assign({}, state.students[idx], entry);
        updated++;
      } else {
        state.students.push(entry);
        added++;
      }
    });
    saveData();
    renderStudents();
    showToast(`Impor selesai. Ditambah: ${added}, Diupdate: ${updated}`);
  };

  // Reports
  let reportPieChart;
  const renderReport = () => {
    const d = $('#reportDate').value || todayStr();
    const start = new Date(d + 'T00:00:00').getTime();
    const end = new Date(d + 'T23:59:59').getTime();
    const rows = state.attendance.filter(a => {
      const t = new Date(a.timestamp).getTime();
      return t >= start && t <= end;
    }).sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

    // Stat
    const stat = { Hadir: 0, Sakit: 0, Izin: 0, Alfa: 0 };
    rows.forEach(r => { if (stat[r.status] != null) stat[r.status]++; });
    $('#statHadir').textContent = stat.Hadir;
    $('#statSakit').textContent = stat.Sakit;
    $('#statIzin').textContent = stat.Izin;
    $('#statAlfa').textContent = stat.Alfa;

    // Table
    const body = $('#reportTableBody');
    body.innerHTML = '';
    rows.forEach(r => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td class="py-2">${new Date(r.timestamp).toLocaleString('id-ID')}</td>
        <td class="py-2">${r.name}</td>
        <td class="py-2">${r.class}</td>
        <td class="py-2"><span class="px-2 py-0.5 rounded text-xs ${badgeClass(r.status)}">${r.status}</span></td>
        <td class="py-2">${r.via}</td>
      `;
      body.appendChild(tr);
    });

    // Pie chart
    const ctx = $('#reportPie').getContext('2d');
    if (reportPieChart) reportPieChart.destroy();
    reportPieChart = new Chart(ctx, {
      type: 'pie',
      data: {
        labels: ['Hadir', 'Sakit', 'Izin', 'Alfa'],
        datasets: [{
          data: [stat.Hadir, stat.Sakit, stat.Izin, stat.Alfa],
          backgroundColor: ['#10b981', '#f59e0b', '#0ea5e9', '#f43f5e']
        }]
      },
      options: {
        responsive: true,
        plugins: {
          legend: { position: 'bottom' }
        }
      }
    });

    // Live log (append last 10)
    const live = $('#liveLog');
    const recent = rows.slice(0, 10).reverse();
    live.innerHTML = '';
    recent.forEach(r => {
      const div = document.createElement('div');
      div.textContent = `[${new Date(r.timestamp).toLocaleTimeString('id-ID')}] ${r.name} (${r.class}) - ${r.status}`;
      live.appendChild(div);
    });
  };

  const exportReportXLSX = () => {
    const d = $('#reportDate').value || todayStr();
    const start = new Date(d + 'T00:00:00').getTime();
    const end = new Date(d + 'T23:59:59').getTime();
    const rows = state.attendance.filter(a => {
      const t = new Date(a.timestamp).getTime();
      return t >= start && t <= end;
    }).sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
    const ws = XLSX.utils.json_to_sheet(rows.map(r => ({
      Waktu: new Date(r.timestamp).toLocaleString('id-ID'),
      Nama: r.name,
      Kelas: r.class,
      Status: r.status,
      Via: r.via
    })));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, `Laporan_${d}`);
    XLSX.writeFile(wb, `laporan_${d}.xlsx`);
  };

  // Recap
  const computeRecap = () => {
    const start = $('#recapStart').value ? new Date($('#recapStart').value + 'T00:00:00') : new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    const end = $('#recapEnd').value ? new Date($('#recapEnd').value + 'T23:59:59') : new Date();
    const fk = $('#recapFilterKelas').value;
    const sTime = start.getTime();
    const eTime = end.getTime();
    const logs = state.attendance.filter(a => {
      const t = new Date(a.timestamp).getTime();
      return t >= sTime && t <= eTime;
    });
    const students = state.students
      .filter(s => !fk || s.class === fk)
      .sort((a, b) => a.class.localeCompare(b.class) || a.name.localeCompare(b.name));
    const rows = students.map(st => {
      const l = logs.filter(a => a.studentId === st.id);
      const Hadir = l.filter(x => x.status === 'Hadir').length;
      const Sakit = l.filter(x => x.status === 'Sakit').length;
      const Izin = l.filter(x => x.status === 'Izin').length;
      const Alfa = l.filter(x => x.status === 'Alfa').length;
      const Total = l.length;
      const percent = Total > 0 ? ((Hadir / Total) * 100).toFixed(1) : '0.0';
      return { name: st.name, class: st.class, Hadir, Sakit, Izin, Alfa, Total, percent };
    });
    const body = $('#recapTableBody');
    body.innerHTML = '';
    rows.forEach(r => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td class="py-2">${r.name}</td>
        <td class="py-2">${r.class}</td>
        <td class="py-2">${r.Hadir}</td>
        <td class="py-2">${r.Sakit}</td>
        <td class="py-2">${r.Izin}</td>
        <td class="py-2">${r.Alfa}</td>
        <td class="py-2">${r.Total}</td>
        <td class="py-2">${r.percent}%</td>
      `;
      body.appendChild(tr);
    });
    return rows;
  };

  const exportRecapXLSX = () => {
    const rows = computeRecap();
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Rekap');
    XLSX.writeFile(wb, `rekap_${$('#recapStart').value || todayStr()}_${$('#recapEnd').value || todayStr()}.xlsx`);
  };

  // Profiles
  let radarChart;
  const populateProfileList = () => {
    const sel = $('#profileStudent');
    sel.innerHTML = '';
    state.students.sort((a, b) => a.class.localeCompare(b.class) || a.name.localeCompare(b.name)).forEach(s => {
      const opt = document.createElement('option');
      opt.value = s.id; opt.textContent = `${s.name} (${s.class})`;
      sel.appendChild(opt);
    });
    if (sel.options.length > 0) sel.selectedIndex = 0;
  };

  const openProfile = () => {
    const id = $('#profileStudent').value;
    if (!id) return;
    const s = state.students.find(x => x.id === id);
    if (!s) return;
    $('#profileDetail').classList.remove('hidden');
    $('#profilePhoto').src = s.photo || 'https://via.placeholder.com/160?text=F';
    $('#profileName').textContent = s.name;
    $('#profileClass').textContent = s.class;
    $('#profileId').textContent = `ID: ${s.id}`;
    $('#profileNotes').value = s.notes || '';
    const skills = s.skills || defaultSkills();
    $('#skillDribbling').value = skills.dribbling ?? 50;
    $('#skillPassing').value = skills.passing ?? 50;
    $('#skillShooting').value = skills.shooting ?? 50;
    $('#skillDefense').value = skills.defense ?? 50;
    $('#skillSpeed').value = skills.speed ?? 50;
    $('#skillStamina').value = skills.stamina ?? 50;
    renderProfileRadar();
    renderProfileHistory(id);
  };

  const renderProfileRadar = () => {
    const labels = ['Dribbling', 'Passing', 'Shooting', 'Defense', 'Speed', 'Stamina'];
    const vals = [
      Number($('#skillDribbling').value),
      Number($('#skillPassing').value),
      Number($('#skillShooting').value),
      Number($('#skillDefense').value),
      Number($('#skillSpeed').value),
      Number($('#skillStamina').value)
    ];
    const ctx = $('#profileRadar').getContext('2d');
    if (radarChart) radarChart.destroy();
    radarChart = new Chart(ctx, {
      type: 'radar',
      data: {
        labels,
        datasets: [{
          label: 'Kemampuan',
          data: vals,
          fill: true,
          backgroundColor: 'rgba(14,165,233,0.2)',
          borderColor: '#0ea5e9',
          pointBackgroundColor: '#0ea5e9'
        }]
      },
      options: {
        scales: {
          r: {
            suggestedMin: 0,
            suggestedMax: 100,
            ticks: { stepSize: 20 }
          }
        },
        plugins: { legend: { display: false } }
      }
    });
  };

  const renderProfileHistory = (studentId) => {
    const logs = state.attendance.filter(a => a.studentId === studentId).sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
    const body = $('#profileHistoryBody');
    body.innerHTML = '';
    logs.forEach(l => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td class="py-2">${new Date(l.timestamp).toLocaleString('id-ID')}</td>
        <td class="py-2"><span class="px-2 py-0.5 rounded text-xs ${badgeClass(l.status)}">${l.status}</span></td>
        <td class="py-2">${l.via}</td>
      `;
      body.appendChild(tr);
    });
  };

  // Settings
  const loadSettingsForm = () => {
    $('#setTitle').value = state.settings.title || '';
    $('#setSchool').value = state.settings.school || '';
    $('#setYear').value = state.settings.academicYear || '';
    $('#setGasUrl').value = state.settings.gasUrl || '';
  };

  const saveSettingsForm = () => {
    state.settings.title = $('#setTitle').value || 'Absensi Harian Siswa';
    state.settings.school = $('#setSchool').value || 'MTsN 2 Kotim';
    state.settings.academicYear = $('#setYear').value || '';
    saveData();
    showToast('Pengaturan disimpan');
  };

  const saveLogo = async (file) => {
    const dataUrl = await readFileAsDataURL(file);
    state.settings.logo = dataUrl;
    saveData();
    showToast('Logo diperbarui');
  };

  const saveGas = () => {
    state.settings.gasUrl = $('#setGasUrl').value.trim();
    saveData();
    showToast('Integrasi GAS disimpan');
  };

  // Optional push to GAS
  const pushAttendanceToGas = async (entry) => {
    const url = state.settings.gasUrl;
    if (!url) return;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'ABSENSI', payload: entry })
      });
      if (!res.ok) throw new Error('Network error');
      // Optional: showToast('Data dikirim ke server');
    } catch (e) {
      console.warn('GAS push failed', e);
    }
  };

  // Hook attendance to GAS (debounced)
  const pushAttendance = debounce((entry) => pushAttendanceToGas(entry), 500);

  // Export all data
  const exportAllData = () => {
    const data = JSON.stringify(state, null, 2);
    const blob = new Blob([data], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `backup_absensi_${todayStr()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const importAllData = async (file) => {
    const text = await file.text();
    const obj = JSON.parse(text);
    if (!obj || typeof obj !== 'object') throw new Error('Invalid backup');
    state = Object.assign(state, obj);
    saveData();
    renderHeader();
    renderStudents();
    renderReport();
    populateProfileList();
    showToast('Data berhasil dimuat');
  };

  // Event bindings
  const bindEvents = () => {
    // Tabs
    $$('.tab-btn').forEach(b => b.addEventListener('click', () => switchTab(b.dataset.tab)));

    // Scanner
    $('#btnStartScan').addEventListener('click', startScanner);
    $('#btnStopScan').addEventListener('click', stopScanner);
    $('#btnSwitchCam').addEventListener('click', async () => {
      const cams = devices.filter(d => d.kind === 'videoinput');
      if (cams.length < 2) return;
      currentDeviceIdx = (currentDeviceIdx + 1) % cams.length;
      await openCamera(cams[currentDeviceIdx].deviceId);
    });

    // Manual
    $('#manualTime').value = new Date().toISOString().slice(0, 16);
    $('#manualSearch').addEventListener('input', debounce((e) => {
      const q = e.target.value.toLowerCase().trim();
      const sug = $('#manualSuggestions');
      sug.innerHTML = '';
      if (!q) { sug.classList.add('hidden'); return; }
      const list = state.students.filter(s => s.name.toLowerCase().includes(q) || s.id.includes(q)).slice(0, 8);
      if (list.length === 0) { sug.classList.add('hidden'); return; }
      list.forEach(s => {
        const div = document.createElement('div');
        div.className = 'px-3 py-2 hover:bg-slate-100 cursor-pointer';
        div.textContent = `${s.name} (${s.class}) • ${s.id}`;
        div.addEventListener('click', () => {
          $('#manualSearch').value = `${s.name} (${s.class}) • ${s.id}`;
          $('#manualStudentId').value = s.id;
          sug.classList.add('hidden');
        });
        sug.appendChild(div);
      });
      sug.classList.remove('hidden');
    }, 150));
    $('#formManual').addEventListener('submit', (e) => {
      e.preventDefault();
      const idStr = $('#manualSearch').value;
      const id = $('#manualStudentId').value || (state.students.find(s => idStr.includes(s.id))?.id);
      const student = state.students.find(s => s.id === id);
      if (!student) { showToast('Pilih siswa dari saran'); return; }
      const status = $('#manualStatus').value;
      const ts = $('#manualTime').value ? new Date($('#manualTime').value) : new Date();
      const entry = {
        timestamp: ts.toISOString(),
        studentId: student.id,
        name: student.name,
        class: student.class,
        status,
        via: 'Manual'
      };
      state.attendance.push(entry);
      saveData();
      pushAttendance(entry);
      renderManualTable();
      renderReport();
      showToast('Kehadiran disimpan');
      // reset minimal fields
      $('#manualSearch').value = '';
      $('#manualStudentId').value = '';
    });
    $('#formManual').addEventListener('reset', () => {
      $('#manualStudentId').value = '';
      setTimeout(() => {
        $('#manualTime').value = new Date().toISOString().slice(0, 16);
        renderManualTable();
      }, 0);
    });

    // Students
    $('#btnAddStudent').addEventListener('click', () => openStudentModal(null));
    $('#closeStudentModal').addEventListener('click', closeStudentModal);
    $('#cancelStudentBtn').addEventListener('click', closeStudentModal);
    $('#studentPhoto').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const dataUrl = await readFileAsDataURL(file);
      let prev = $('#studentPhotoPreview');
      if (!prev) {
        prev = document.createElement('img');
        prev.id = 'studentPhotoPreview';
        prev.className = 'w-20 h-20 rounded object-cover border border-slate-200 mt-2';
        $('#studentForm').appendChild(prev);
      }
      prev.src = dataUrl;
      prev.dataset.temp = dataUrl;
    });
    $('#studentForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const orig = $('#studentIdOrig').value || null;
      const id = $('#studentId').value.trim();
      const name = $('#studentName').value.trim();
      const cls = $('#studentClass').value.trim();
      if (!id || !name || !cls) { showToast('Lengkapi data'); return; }
      const idx = state.students.findIndex(s => s.id === id);
      const photo = $('#studentPhotoPreview')?.dataset?.temp || (orig ? (state.students.find(s => s.id === orig)?.photo || '') : '');
      const notes = $('#studentNotes').value || '';
      const entry = {
        id, name, class: cls, photo, notes,
        skills: state.students.find(s => s.id === (orig || id))?.skills || defaultSkills()
      };
      if (orig && orig !== id) {
        // Changing ID -> ensure uniqueness
        if (state.students.some(s => s.id === id && s.id !== orig)) {
          showToast('ID sudah digunakan');
          return;
        }
        // Update attendance references
        state.attendance.forEach(a => { if (a.studentId === orig) a.studentId = id; });
        // Replace student
        const oldIdx = state.students.findIndex(s => s.id === orig);
        state.students.splice(oldIdx, 1, entry);
      } else {
        if (idx >= 0) {
          state.students[idx] = Object.assign({}, state.students[idx], entry);
        } else {
          state.students.push(entry);
        }
      }
      saveData();
      renderStudents();
      closeStudentModal();
      showToast('Siswa disimpan');
    });
    $('#deleteStudentBtn').addEventListener('click', () => {
      const orig = $('#studentIdOrig').value;
      if (orig && confirm('Hapus siswa ini?')) {
        state.students = state.students.filter(s => s.id !== orig);
        saveData();
        renderStudents();
        closeStudentModal();
        showToast('Siswa dihapus');
      }
    });
    $('#btnExportStudents').addEventListener('click', exportStudentsXLSX);
    $('#btnImportStudents').addEventListener('click', () => $('#importStudentsFile').click());
    $('#importStudentsFile').addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (file) importStudentsXLSX(file).catch(err => showToast('Gagal Impor: ' + err.message));
      e.target.value = '';
    });
    $('#filterKelas').addEventListener('change', renderStudents);
    $('#searchStudent').addEventListener('input', debounce(renderStudents, 150));

    // Reports
    $('#reportDate').value = todayStr();
    $('#btnRefreshReport').addEventListener('click', renderReport);
    $('#btnExportReportExcel').addEventListener('click', exportReportXLSX);
    $('#btnCopyReportLog').addEventListener('click', async () => {
      const text = $('#liveLog').innerText;
      await navigator.clipboard.writeText(text);
      showToast('Log disalin');
    });
    $('#btnSaveReportNotes').addEventListener('click', () => {
      // Optional: save per-date notes in a shadow structure
      const d = $('#reportDate').value || todayStr();
      const notes = $('#reportNotes').value || '';
      state.attendance._notes = state.attendance._notes || {};
      state.attendance._notes[d] = notes;
      saveData();
      showToast('Catatan disimpan');
    });
    // When switching to report, preload saved notes
    const observerReport = new MutationObserver(() => {
      if (!$('#tab-reports').classList.contains('hidden')) {
        const d = $('#reportDate').value || todayStr();
        $('#reportNotes').value = state.attendance._notes?.[d] || '';
      }
    });
    observerReport.observe($('#tab-reports'), { attributes: true, attributeFilter: ['class'] });

    // Recap
    $('#btnComputeRecap').addEventListener('click', computeRecap);
    $('#btnExportRecap').addEventListener('click', exportRecapXLSX);

    // Profiles
    $('#btnOpenProfileFromList').addEventListener('click', openProfile);
    $('#profileStudent').addEventListener('change', openProfile);
    $('#btnSaveProfileNotes').addEventListener('click', () => {
      const id = $('#profileStudent').value;
      const s = state.students.find(x => x.id === id);
      if (!s) return;
      s.notes = $('#profileNotes').value || '';
      saveData();
      showToast('Catatan disimpan');
    });
    ['skillDribbling','skillPassing','skillShooting','skillDefense','skillSpeed','skillStamina'].forEach(id => {
      $(`#${id}`).addEventListener('input', renderProfileRadar);
    });
    $('#btnSaveSkills').addEventListener('click', () => {
      const id = $('#profileStudent').value;
      const s = state.students.find(x => x.id === id);
      if (!s) return;
      s.skills = {
        dribbling: Number($('#skillDribbling').value),
        passing: Number($('#skillPassing').value),
        shooting: Number($('#skillShooting').value),
        defense: Number($('#skillDefense').value),
        speed: Number($('#skillSpeed').value),
        stamina: Number($('#skillStamina').value)
      };
      saveData();
      showToast('Skill disimpan');
    });

    // Settings
    loadSettingsForm();
    $('#btnSaveSettings').addEventListener('click', saveSettingsForm);
    $('#setLogo').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (file) await saveLogo(file);
      e.target.value = '';
    });
    $('#btnSaveGas').addEventListener('click', saveGas);
    $('#btnResetAll').addEventListener('click', () => {
      if (!confirm('Yakin reset semua data? Tindakan ini tidak dapat dibatalkan.')) return;
      localStorage.removeItem(STORAGE_KEY);
      location.reload();
    });

    // Help
    $('#btnHelp').addEventListener('click', () => {
      alert(`Sistem Absensi Harian Siswa v${VERSION}\n\n- Gunakan QR Scan untuk absen cepat.\n- Input Manual untuk kasus khusus.\n- Data tersimpan offline di perangkat ini.\n- Ekspor ke Excel untuk backup/arsip.`);
    });

    // Push GAS hook: intercept addAttendance calls
    const origAddAttendance = addAttendance;
    window.addAttendance = (studentId, status, via) => {
      const entry = origAddAttendance(studentId, status, via);
      pushAttendance(entry);
      return entry;
    };
  };

  // Initialize
  const init = () => {
    loadData();
    renderHeader();
    bindEvents();
    renderManualTable();
    renderStudents();
    renderReport();
    populateProfileList();
    // Default active tab
    switchTab('tab-scan');
  };

  document.addEventListener('DOMContentLoaded', init);
})();