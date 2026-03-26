import { $, norm, sha256 } from './utils.js';
import { getJson, setJson, del, cleanEmail } from './storage.js';

const USERS_KEY = "nazar_users_v1";
const SESSION_KEY = "nazar_session_v1";

function loadUsers(){
  return getJson(USERS_KEY, []);
}
function saveUsers(users){
  setJson(USERS_KEY, users);
}

export function getSession(){
  return getJson(SESSION_KEY, null);
}
export function clearSession(){
  del(SESSION_KEY);
}


export async function register(name, email, password){
  name = norm(name);
  email = cleanEmail(email);
  password = norm(password);

  if (!name) throw new Error("Name fehlt.");
  if (!email.includes("@")) throw new Error("E-Mail ungültig.");
  if (password.length < 6) throw new Error("Passwort min. 6 Zeichen.");

  const users = loadUsers();
  if (users.some(u => u.email === email)) throw new Error("E-Mail existiert schon.");

  const id = crypto.randomUUID?.() || String(Date.now())+Math.random();
  const pass = await sha256(password);
  const user = { id, name, email, pass };
  users.push(user);
  saveUsers(users);

  setJson(SESSION_KEY, { type: 'admin', userId: id });
  return user;
}

export async function login(email, password){
  email = cleanEmail(email);
  password = norm(password);

  const users = loadUsers();
  const u = users.find(x => x.email === email);
  if (!u) throw new Error("User nicht gefunden.");

  const pass = await sha256(password);
  if (pass !== u.pass) throw new Error("Passwort falsch.");

  setJson(SESSION_KEY, { type: 'admin', userId: u.id });
  return u;
}

export function getUserById(id){
  const users = loadUsers();
  return users.find(u => u.id === id) || null;
}

export function wireAuthUI(onAuthed){
  const overlay = $("authOverlay");
  const tabLogin = $("tabLogin");
  const tabRegister = $("tabRegister");
  const loginPane = $("loginPane");
  const registerPane = $("registerPane");

  const show = (mode) => {
    const isLogin = mode === "login";
    tabLogin.classList.toggle("active", isLogin);
    tabRegister.classList.toggle("active", mode === 'register');

    loginPane.classList.toggle("hidden", !isLogin);
    registerPane.classList.toggle("hidden", mode !== 'register');
  };

  tabLogin.addEventListener("click", ()=>show("login"));
  tabRegister.addEventListener("click", ()=>show("register"));

  $("btnRegister").addEventListener("click", async ()=>{
    try{
      const user = await register($("regName").value, $("regEmail").value, $("regPassword").value);
      overlay.classList.add("hidden");
      onAuthed(user);
    }catch(e){
      alert(e.message || String(e));
    }
  });

  $("btnLogin").addEventListener("click", async ()=>{
    try{
      const user = await login($("loginEmail").value, $("loginPassword").value);
      overlay.classList.add("hidden");
      onAuthed(user);
    }catch(e){
      alert(e.message || String(e));
    }
  });

  return { showOverlay: ()=>overlay.classList.remove("hidden"), hideOverlay: ()=>overlay.classList.add("hidden") };
}
