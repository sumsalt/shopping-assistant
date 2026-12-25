import { restartStoppedTasksHandler } from '../../tasks/engine/handlers'
import { timedOrderService } from '../../tasks/kinds'

export default restartStoppedTasksHandler(timedOrderService)
