import { restartTasksHandler } from '../../tasks/engine/handlers'
import { priceService } from '../../tasks/kinds'

export default restartTasksHandler(priceService)
