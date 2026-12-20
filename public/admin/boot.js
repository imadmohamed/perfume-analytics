'use strict';
$('#lf').onsubmit = async (e) => {
  e.preventDefault(); $('#lerr').textContent = '';
  const r = await fetch('/api/admin/login', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: $('#le').value, password: $('#lp').value }) });
  if (!r.ok) { $('#lerr').textContent = (await r.json().catch(() => ({}))).error || 'Sign-in failed'; return; }
  $('#lp').value = ''; start();
};
start();
