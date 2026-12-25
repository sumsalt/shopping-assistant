import { restartStoppedTasksHandler } from '../../tasks/engine/handlers'
import { priceService } from '../../tasks/kinds'

export default restartStoppedTasksHandler(priceService)
