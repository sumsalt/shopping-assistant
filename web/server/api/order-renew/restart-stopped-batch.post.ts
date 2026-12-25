import { restartStoppedTasksHandler } from '../../tasks/engine/handlers'
import { renewService } from '../../tasks/kinds'

export default restartStoppedTasksHandler(renewService)
