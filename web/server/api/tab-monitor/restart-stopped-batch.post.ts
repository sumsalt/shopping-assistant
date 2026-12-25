import { restartStoppedTasksHandler } from '../../tasks/engine/handlers'
import { tabService } from '../../tasks/kinds'

export default restartStoppedTasksHandler(tabService)
