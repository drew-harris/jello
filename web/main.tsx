import { Show, createSignal } from "solid-js"
import { render } from "solid-js/web"
import { Viewer } from "./viewer"
import "./style.css"

const initial = location.hash.slice(1)
if (initial) {
  history.replaceState(null, "", "/")
  sessionStorage.setItem("jello", initial)
}
const [token, setToken] = createSignal(sessionStorage.getItem("jello") ?? "")
const [pairError, setPairError] = createSignal("")
async function read<T>(name: string, input: object, signal?: AbortSignal) {
  const response = await fetch("/api/" + name, {
    method: "POST", signal, body: JSON.stringify(input),
    headers: { Authorization: "Bearer " + token(), "Content-Type": "application/json" },
  })
  const result = await response.json()
  if (response.status === 403) {
    sessionStorage.removeItem("jello")
    setPairError(result)
    setToken("")
  }
  if (!response.ok) throw Error(result)
  return result as { root: string; host: string; data: T }
}

function Pair() {
  let field!: HTMLInputElement
  return <form class="pair" onSubmit={e => {
    e.preventDefault()
    const key = field.value.trim().split("#").at(-1)!
    sessionStorage.setItem("jello", key)
    setToken(key)
  }}>
    <h2>Jello · JJ Log</h2>
    <p>{pairError() || "Paste the private link from the Jello terminal."}</p>
    <input ref={field} type="password" aria-label="Private link" required autofocus/>
    <button>Connect</button>
  </form>
}

render(() => <Show when={token()} fallback={<Pair/>}><Viewer read={read}/></Show>, document.getElementById("app")!)
