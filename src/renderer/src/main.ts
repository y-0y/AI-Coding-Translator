import { createApp } from 'vue'
import App from './App.vue'
import { initAppearance } from './appearance'
import { watchTitleBar } from './title-bar'
import 'katex/dist/katex.css'
import './styles/tokens.css'
import './styles/materials.css'
import './style.css'
import './macos.css'
import './styles/workspace.css'
import './styles/home.css'
import './styles/settings.css'

initAppearance()
watchTitleBar()
createApp(App).mount('#app')
