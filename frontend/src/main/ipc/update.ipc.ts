import { updates } from '../services/updater'
import { handle } from './handle'

handle('update.status', () => updates().status())

handle('update.check', () => updates().check())

handle('update.download', () => updates().download())

handle('update.install', () => updates().install())
