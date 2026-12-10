import { restartTasksHandler } from '../../tasks/engine/handlers'
import { stockService } from '../../tasks/kinds'

export default restartTasksHandler(stockService)
