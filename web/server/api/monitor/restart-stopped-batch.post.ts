import { restartStoppedTasksHandler } from '../../tasks/engine/handlers'
import { stockService } from '../../tasks/kinds'

export default restartStoppedTasksHandler(stockService)
