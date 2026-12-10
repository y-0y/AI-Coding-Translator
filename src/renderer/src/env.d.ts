/// <reference types="vite/client" />
import type { ActApi } from '../../shared/types'

declare global {
  interface Window {
    act: ActApi
  }
}

declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent<object, object, unknown>
  export default component
}
